/**
 * The HTTP application: request IDs, the authentication gate, the one error
 * shape, and the routes (blueprint §8).
 */
import { randomUUID } from 'node:crypto';
import type { ServerResponse } from 'node:http';
import {
  errorCodes,
  fastify,
  type FastifyInstance,
  type FastifyPluginAsync,
  type FastifyReply,
  type FastifyRequest,
} from 'fastify';
import {
  decideAccess,
  endpointIdentity,
  routeAccess,
  type IdentityKind,
  type Principal,
  type TokenTable,
} from './auth/index.js';
import { AppError, clientErrorAnswer, errorResponse, toErrorResponse } from './errors/index.js';
import { healthRoutes } from './routes/health.js';
import { lacksRequiredHost, parseJsonBody } from './validation/index.js';
import type { Logger } from '../platform/logging/index.js';

declare module 'fastify' {
  interface FastifyContextConfig {
    /** The identity kind a route needs; routes without it are open. */
    auth?: IdentityKind;
  }
  interface FastifyRequest {
    /** The authenticated caller of a route that needs one. */
    principal: Principal | null;
  }
}

export const REQUEST_ID_HEADER = 'X-Request-Id';

/** Longest path parameter the router matches; anything shorter reaches validation. */
export const MAX_PATH_PARAM_LENGTH = 8_192;

/** An incoming X-Request-Id is reused only when it is a short, safe token. */
const INCOMING_REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;

export function requestIdFor(incoming: string | string[] | undefined): string {
  return typeof incoming === 'string' && INCOMING_REQUEST_ID.test(incoming)
    ? incoming
    : randomUUID();
}

/** How long a socket answered by clientErrorHandler may wait for its client to close it. */
const CLIENT_ERROR_LINGER_MS = 5_000;

const MISSING_HOST_MESSAGE = 'The Host header is required.';

/**
 * 400 INVALID_REQUEST for an HTTP/1.1 request without Host (api/validation
 * lacksRequiredHost), or undefined. It is checked before authentication, as
 * Node.js checked it before the app saw the request; it is logged at WARN and
 * closes the connection, like a request the parser refuses (X-2).
 */
function missingHostError(request: FastifyRequest, reply: FastifyReply): AppError | undefined {
  if (!lacksRequiredHost(request.raw.httpVersion, request.headers.host)) {
    return undefined;
  }
  request.log.warn({ code: 'INVALID_REQUEST' }, 'request refused: no Host header');
  void reply.header('Connection', 'close');
  return new AppError('INVALID_REQUEST', MISSING_HOST_MESSAGE);
}

export interface AppDependencies {
  readonly logger: Logger;
  readonly tokens: TokenTable;
  /** Readiness for GET /health: database reachable and migrations applied. */
  readonly isReady: () => Promise<boolean>;
  /** Further routes: the modules' routes and, in the test profile, /_test/*. */
  readonly plugins?: readonly FastifyPluginAsync[];
}

export async function buildApp(deps: AppDependencies): Promise<FastifyInstance> {
  const app = fastify({
    loggerInstance: deps.logger,
    genReqId: (request) => requestIdFor(request.headers['x-request-id']),
    // A path ID longer than the router's default of 100 characters would be a
    // router 404; matching it lets validation answer 400 (§8.2, §8.5 contract 5).
    routerOptions: { maxParamLength: MAX_PATH_PARAM_LENGTH },
    // The router refuses a path it cannot decode, or a path parameter longer
    // than maxParamLength, before any route or hook runs. Authentication and
    // the identity-kind check still come first for a path that names an
    // endpoint of §8.1, so a caller without the right token gets 401 or 403,
    // never a 400 (§8.5 contract 5).
    frameworkErrors: (error, request, reply) => {
      const raw = reply as unknown as FastifyReply;
      const required = endpointIdentity(request.method, request.url);
      const decision =
        required === undefined
          ? undefined
          : decideAccess(request.headers.authorization ?? '', required, deps.tokens);
      const { status, body } = toErrorResponse(
        missingHostError(request, raw) ??
          (decision === undefined || decision.allowed ? error : new AppError(decision.code)),
      );
      if (body.code === 'UNAUTHENTICATED') {
        void raw.header('WWW-Authenticate', 'Bearer');
      }
      void raw.header(REQUEST_ID_HEADER, request.id).status(status).send(body);
    },
    // Node.js answers an HTTP/1.1 request without Host itself, with an empty
    // 400 and no request ID; the app refuses it instead (missingHostError), in
    // the one error shape (X-2).
    http: { requireHostHeader: false },
    // A request Node's HTTP parser refuses never reaches a route or hook. It
    // gets 400 INVALID_REQUEST in the one error shape with a fresh request ID
    // (api/errors clientErrorAnswer), and is logged at WARN (X-2, §8.3, NFR-4).
    clientErrorHandler: (error, socket) => {
      // Gone, or already answered (the parser can report one request twice).
      if (socket.destroyed || socket.writableEnded) {
        return;
      }
      const requestId = requestIdFor(undefined);
      const answer = clientErrorAnswer(error.code, requestId);
      if (answer === undefined) {
        socket.destroy();
        return;
      }
      deps.logger.warn(
        { reqId: requestId, parserCode: error.code, code: 'INVALID_REQUEST' },
        'request refused by the HTTP parser',
      );
      const send = (): void => {
        if (!socket.writable || socket.writableEnded) {
          socket.destroy();
          return;
        }
        // end(), not write() and destroy(): the client may still be sending
        // (an oversized header), and closing with unread data resets the
        // connection before the client reads the answer. The timer closes a
        // socket whose client never closes its side.
        socket.end(answer);
        setTimeout(() => socket.destroy(), CLIENT_ERROR_LINGER_MS).unref();
      };
      // The refused bytes may follow a whole request on the same connection
      // (a Content-Length shorter than the body). Its response goes first, so
      // the client gets the responses in order; Node.js keeps the response in
      // flight on the socket as _httpMessage.
      const inFlight = (socket as { _httpMessage?: ServerResponse | null })._httpMessage;
      if (inFlight === undefined || inFlight === null || inFlight.closed) {
        send();
      } else {
        inFlight.once('close', send);
      }
    },
  }) as unknown as FastifyInstance;

  app.decorateRequest('principal', null);

  // JSON bodies (X-3, X-4): api/validation parses them, keeping the literal of
  // every number and dropping __proto__ and constructor keys. The body limit,
  // the authentication gate before parsing, and the messages of the
  // framework's parser for an empty or malformed body stay as they were.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (_request, body, done) => {
    const parsed = parseJsonBody(body as string);
    if (parsed.ok) {
      done(null, parsed.value);
    } else {
      done(
        parsed.reason === 'EMPTY'
          ? new errorCodes.FST_ERR_CTP_EMPTY_JSON_BODY()
          : new errorCodes.FST_ERR_CTP_INVALID_JSON_BODY(),
        undefined,
      );
    }
  });

  // Every route gets the identity kind of blueprint §8.1 (api/auth). A route
  // that is not open and has no kind fails start-up (§4.5 contract 4).
  app.addHook('onRoute', (route) => {
    const access = routeAccess(route.method, route.url, route.config?.auth);
    route.config = { ...route.config, auth: access === 'open' ? undefined : access };
  });

  app.addHook('onRequest', async (request, reply) => {
    void reply.header(REQUEST_ID_HEADER, request.id);
    const hostError = missingHostError(request, reply);
    if (hostError !== undefined) {
      throw hostError;
    }
    const required = request.routeOptions.config.auth;
    if (required === undefined) {
      return;
    }
    const decision = decideAccess(request.headers.authorization ?? '', required, deps.tokens);
    if (!decision.allowed) {
      throw new AppError(decision.code);
    }
    const { principal } = decision;
    request.principal = principal;
    request.log = request.log.child(
      principal.kind === 'operator'
        ? { principal: principal.kind, tenantId: principal.tenantId }
        : { principal: principal.kind },
    );
    reply.log = request.log;
  });

  app.setErrorHandler(async (error, request, reply) => {
    const { status, body } = toErrorResponse(error);
    if (body.code === 'INTERNAL') {
      request.log.error({ err: error, code: body.code }, body.message);
    } else if (body.code === 'UNAVAILABLE') {
      request.log.warn({ code: body.code }, body.message);
    } else {
      request.log.info({ code: body.code }, body.message);
    }
    if (body.code === 'UNAUTHENTICATED') {
      void reply.header('WWW-Authenticate', 'Bearer');
    }
    return reply.status(status).send(body);
  });

  app.setNotFoundHandler(async (_request, reply) => {
    const { status, body } = errorResponse('NOT_FOUND');
    return reply.status(status).send(body);
  });

  await app.register(healthRoutes({ isReady: deps.isReady }));
  for (const plugin of deps.plugins ?? []) {
    await app.register(plugin);
  }
  return app;
}

/** The authenticated operator's tenant; only for routes declared with `auth: 'operator'`. */
export function operatorTenant(principal: Principal | null): string {
  if (principal?.kind !== 'operator') {
    throw new Error('Route needs an operator principal; declare it with config.auth = "operator".');
  }
  return principal.tenantId;
}
