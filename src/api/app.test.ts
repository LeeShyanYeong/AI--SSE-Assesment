import { Writable } from 'node:stream';
import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp, operatorTenant, requestIdFor } from './app.js';
import { createTokenTable } from './auth/index.js';
import { AppError } from './errors/index.js';
import { createLogger } from '../platform/logging/index.js';

const tokens = createTokenTable({
  tenantAToken: 'tenant-a-token',
  tenantBToken: 'tenant-b-token',
  gatewayToken: 'telemetry-gateway-token',
});

const TENANT_A = { authorization: 'Bearer tenant-a-token' };

/** Routes that exist only in this test, to exercise the gate and the error handler. */
const probeRoutes: FastifyPluginAsync = async (app) => {
  app.post('/probe/operator', { config: { auth: 'operator' } }, async (request) => ({
    tenant: operatorTenant(request.principal),
    body: request.body,
  }));
  app.post('/probe/gateway', { config: { auth: 'gateway' } }, async (request) => ({
    kind: request.principal?.kind,
  }));
  app.get('/probe/conflict', { config: { auth: 'operator' } }, async () => {
    throw new AppError('SOURCE_IN_USE');
  });
  app.get('/probe/crash', { config: { auth: 'operator' } }, async () => {
    throw new Error('secret detail');
  });
};

function logCapture(): { stream: Writable; lines: () => Record<string, unknown>[] } {
  const chunks: string[] = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      chunks.push(chunk.toString());
      callback();
    },
  });
  return {
    stream,
    lines: () =>
      chunks
        .join('')
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}

let app: FastifyInstance | undefined;
let logs = logCapture();

async function start(ready = true): Promise<FastifyInstance> {
  logs = logCapture();
  app = await buildApp({
    logger: createLogger('info', logs.stream),
    tokens,
    isReady: async () => ready,
    plugins: [probeRoutes],
  });
  return app;
}

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('GET /health', () => {
  it('is 200 and open to anyone when ready', async () => {
    const response = await (await start()).inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ status: 'UP' });
  });

  it('is 503 UNAVAILABLE in the one error shape before the app is ready', async () => {
    const response = await (await start(false)).inject({ method: 'GET', url: '/health' });
    expect(response.statusCode).toBe(503);
    expect(response.json()).toEqual({ code: 'UNAVAILABLE', message: 'The service is not ready.' });
    const lines = logs.lines();
    expect(lines.find((line) => line.code === 'UNAVAILABLE')).toMatchObject({ level: 'warn' });
    expect(lines.some((line) => line.level === 'error')).toBe(false);
  });
});

describe('X-Request-Id', () => {
  it('is on a successful response', async () => {
    const response = await (await start()).inject({ method: 'GET', url: '/health' });
    expect(response.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('is on an error response and on a 404', async () => {
    const server = await start();
    const denied = await server.inject({ method: 'POST', url: '/probe/operator' });
    const missing = await server.inject({ method: 'GET', url: '/nowhere' });
    expect(denied.headers['x-request-id']).toBeTruthy();
    expect(missing.headers['x-request-id']).toBeTruthy();
  });

  it('is on a response to a malformed URL', async () => {
    const response = await (await start()).inject({ method: 'GET', url: '/health%' });
    expect(response.headers['x-request-id']).toBeTruthy();
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'INVALID_REQUEST' });
  });

  it('reuses a safe incoming request ID', async () => {
    const response = await (await start()).inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-request-id': 'client-42' },
    });
    expect(response.headers['x-request-id']).toBe('client-42');
  });

  it('replaces an unsafe incoming request ID', () => {
    expect(requestIdFor('a b')).toMatch(/^[0-9a-f-]{36}$/);
    expect(requestIdFor('x'.repeat(129))).toMatch(/^[0-9a-f-]{36}$/);
    expect(requestIdFor(['a', 'b'])).toMatch(/^[0-9a-f-]{36}$/);
    expect(requestIdFor(undefined)).toMatch(/^[0-9a-f-]{36}$/);
    expect(requestIdFor('x'.repeat(128))).toBe('x'.repeat(128));
  });
});

describe('authentication gate', () => {
  it('lets an operator through and passes the tenant to the route', async () => {
    const response = await (await start()).inject({
      method: 'POST',
      url: '/probe/operator',
      headers: { authorization: 'Bearer tenant-b-token' },
      payload: { a: 1 },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ tenant: 'tenant-b', body: { a: 1 } });
  });

  it('lets the gateway through on a gateway route', async () => {
    const response = await (await start()).inject({
      method: 'POST',
      url: '/probe/gateway',
      headers: { authorization: 'Bearer telemetry-gateway-token' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ kind: 'gateway' });
  });

  it('answers a missing token with 401 UNAUTHENTICATED and a Bearer challenge', async () => {
    const response = await (await start()).inject({ method: 'POST', url: '/probe/operator' });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({
      code: 'UNAUTHENTICATED',
      message: 'A valid bearer token is required.',
    });
    expect(response.headers['www-authenticate']).toBe('Bearer');
  });

  it('answers an unknown token with 401', async () => {
    const response = await (await start()).inject({
      method: 'POST',
      url: '/probe/operator',
      headers: { authorization: 'Bearer forged' },
    });
    expect(response.statusCode).toBe(401);
  });

  it('answers a valid token of the wrong kind with 403 FORBIDDEN', async () => {
    const server = await start();
    const operatorOnGateway = await server.inject({
      method: 'POST',
      url: '/probe/gateway',
      headers: { authorization: 'Bearer tenant-a-token' },
    });
    const gatewayOnOperator = await server.inject({
      method: 'POST',
      url: '/probe/operator',
      headers: { authorization: 'Bearer telemetry-gateway-token' },
    });
    expect(operatorOnGateway.statusCode).toBe(403);
    expect(operatorOnGateway.json()).toEqual({
      code: 'FORBIDDEN',
      message: 'This identity may not call this endpoint.',
    });
    expect(gatewayOnOperator.statusCode).toBe(403);
  });

  it('authenticates before it parses the body', async () => {
    const response = await (await start()).inject({
      method: 'POST',
      url: '/probe/operator',
      headers: { 'content-type': 'application/json' },
      payload: '{not json',
    });
    expect(response.statusCode).toBe(401);
  });

  it('answers a malformed body of an authenticated caller with 400 INVALID_REQUEST', async () => {
    const response = await (await start()).inject({
      method: 'POST',
      url: '/probe/operator',
      headers: { 'content-type': 'application/json', authorization: 'Bearer tenant-a-token' },
      payload: '{not json',
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'INVALID_REQUEST' });
  });

  it.each([
    ['__proto__', '{"a":1,"__proto__":{"polluted":true}}'],
    ['an escaped __proto__', '{"a":1,"\\u005f_proto__":{"polluted":true}}'],
    ['constructor.prototype', '{"a":1,"constructor":{"prototype":{"polluted":true}}}'],
    ['a nested __proto__', '{"a":1,"n":{"__proto__":{"polluted":true}}}'],
  ])('ignores %s in a body like any unknown field and pollutes nothing (X-4)', async (_label, payload) => {
    const response = await (await start()).inject({
      method: 'POST',
      url: '/probe/operator',
      headers: { 'content-type': 'application/json', ...TENANT_A },
      payload,
    });
    expect(response.statusCode).toBe(200);
    const { body } = response.json<{ body: Record<string, unknown> }>();
    expect(body.a).toBe(1);
    expect(Object.keys(body).filter((key) => key !== 'a' && key !== 'n')).toEqual([]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect((Object.prototype as Record<string, unknown>).polluted).toBeUndefined();
  });

  it('still authenticates before it parses a body with __proto__ (X-4)', async () => {
    const response = await (await start()).inject({
      method: 'POST',
      url: '/probe/operator',
      headers: { 'content-type': 'application/json' },
      payload: '{"__proto__":{"polluted":true}}',
    });
    expect(response.statusCode).toBe(401);
  });

  it.each([
    ['an empty body', '', "Body cannot be empty when content-type is set to 'application/json'"],
    ['malformed JSON', '{not json', "Body is not valid JSON but content-type is set to 'application/json'"],
    ['JSON cut short', '{"a":', "Body is not valid JSON but content-type is set to 'application/json'"],
  ])('answers %s with 400 INVALID_REQUEST and the same message as before', async (_label, payload, message) => {
    const response = await (await start()).inject({
      method: 'POST',
      url: '/probe/operator',
      headers: { 'content-type': 'application/json', ...TENANT_A },
      payload,
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ code: 'INVALID_REQUEST', message });
  });

  it('accepts a body that starts with a byte-order mark', async () => {
    const response = await (await start()).inject({
      method: 'POST',
      url: '/probe/operator',
      headers: { 'content-type': 'application/json; charset=utf-8', ...TENANT_A },
      payload: '﻿{"a":1}',
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ tenant: 'tenant-a', body: { a: 1 } });
  });

  it('answers a JSON body over 1 MiB with 400 INVALID_REQUEST', async () => {
    const response = await (await start()).inject({
      method: 'POST',
      url: '/probe/operator',
      headers: { 'content-type': 'application/json', ...TENANT_A },
      payload: `{"a":"${'x'.repeat(1_048_576)}"}`,
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'INVALID_REQUEST' });
  });

  it('answers a content type it does not parse with 400 INVALID_REQUEST', async () => {
    const response = await (await start()).inject({
      method: 'POST',
      url: '/probe/operator',
      headers: { 'content-type': 'application/xml', ...TENANT_A },
      payload: '<a/>',
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'INVALID_REQUEST' });
  });

  it('logs the tenant of an authenticated request with its request ID', async () => {
    const server = await start();
    await server.inject({
      method: 'POST',
      url: '/probe/operator',
      headers: { authorization: 'Bearer tenant-a-token', 'x-request-id': 'req-7' },
    });
    const completed = logs.lines().find((line) => line.message === 'request completed');
    expect(completed).toMatchObject({ reqId: 'req-7', tenantId: 'tenant-a', principal: 'operator' });
  });

  it('logs the gateway without a tenant', async () => {
    const server = await start();
    await server.inject({
      method: 'POST',
      url: '/probe/gateway',
      headers: { authorization: 'Bearer telemetry-gateway-token' },
    });
    const completed = logs.lines().find((line) => line.message === 'request completed');
    expect(completed).toMatchObject({ principal: 'gateway' });
    expect(completed).not.toHaveProperty('tenantId');
  });
});

describe('a path the router refuses (bad percent-encoding, overlong parameter): authentication first (§8.5 contract 5)', () => {
  const GATEWAY = { authorization: 'Bearer telemetry-gateway-token' };
  const longId = 'x'.repeat(9_000);

  async function startWithEndpoints(): Promise<FastifyInstance> {
    logs = logCapture();
    app = await buildApp({
      logger: createLogger('info', logs.stream),
      tokens,
      isReady: async () => true,
      plugins: [
        async (server) => {
          server.get('/inverters/:assetId', async () => ({}));
          server.get('/inverters/:assetId/latest', async () => ({}));
          server.post('/telemetry/readings', async () => ({}));
        },
      ],
    });
    return app;
  }

  it.each(['/inverters/%ZZ', '/inverters/%ZZ/latest', `/inverters/${longId}`, `/inverters/${longId}/latest`])(
    'answers GET %s without a token with 401 UNAUTHENTICATED, a Bearer challenge and a request ID',
    async (url) => {
      const response = await (await startWithEndpoints()).inject({ method: 'GET', url });
      expect(response.statusCode).toBe(401);
      expect(response.json()).toEqual({
        code: 'UNAUTHENTICATED',
        message: 'A valid bearer token is required.',
      });
      expect(response.headers['www-authenticate']).toBe('Bearer');
      expect(response.headers['x-request-id']).toBeTruthy();
    },
  );

  it('answers an unknown token with 401', async () => {
    const response = await (await startWithEndpoints()).inject({
      method: 'GET',
      url: '/inverters/%ZZ',
      headers: { authorization: 'Bearer forged' },
    });
    expect(response.statusCode).toBe(401);
  });

  it.each(['/inverters/%ZZ', `/inverters/${longId}`])(
    'answers GET %s with the gateway token with 403 FORBIDDEN and no challenge',
    async (url) => {
      const response = await (await startWithEndpoints()).inject({ method: 'GET', url, headers: GATEWAY });
      expect(response.statusCode).toBe(403);
      expect(response.json()).toEqual({
        code: 'FORBIDDEN',
        message: 'This identity may not call this endpoint.',
      });
      expect(response.headers['www-authenticate']).toBeUndefined();
      expect(response.headers['x-request-id']).toBeTruthy();
    },
  );

  it.each(['/inverters/%ZZ', '/inverters/%ZZ/latest', `/inverters/${longId}`])(
    'answers GET %s with an operator token with 400 INVALID_REQUEST',
    async (url) => {
      const response = await (await startWithEndpoints()).inject({ method: 'GET', url, headers: TENANT_A });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ code: 'INVALID_REQUEST' });
      expect(response.headers['www-authenticate']).toBeUndefined();
      expect(response.headers['x-request-id']).toBeTruthy();
    },
  );

  it('keeps the query string out of the match', async () => {
    const response = await (await startWithEndpoints()).inject({ method: 'GET', url: '/inverters/%ZZ?a=1' });
    expect(response.statusCode).toBe(401);
  });

  it('answers a malformed path that names no endpoint of §8.1 with 400, as for any token', async () => {
    const server = await startWithEndpoints();
    for (const [method, url] of [
      ['GET', '/foo/%ZZ'],
      ['DELETE', '/inverters/%ZZ'],
      ['GET', '/health%'],
      ['GET', '/_test/%ZZ'],
    ] as const) {
      const response = await server.inject({ method, url });
      expect(response.statusCode, `${method} ${url}`).toBe(400);
      expect(response.json()).toMatchObject({ code: 'INVALID_REQUEST' });
    }
  });
});

describe('identity kind per route (§4.5 contract 4, api/auth routeAccess)', () => {
  async function buildWith(plugin: FastifyPluginAsync): Promise<FastifyInstance> {
    logs = logCapture();
    return buildApp({ logger: createLogger('info', logs.stream), tokens, isReady: async () => true, plugins: [plugin] });
  }

  it('refuses to start with a route that is not open and declares no identity kind', async () => {
    await expect(
      buildWith(async (server) => {
        server.get('/undeclared', async () => ({}));
      }),
    ).rejects.toThrow('Route GET /undeclared declares no identity kind');
  });

  it('refuses to start with a business route declared for the wrong kind', async () => {
    await expect(
      buildWith(async (server) => {
        server.post('/telemetry/readings', { config: { auth: 'operator' } }, async () => ({}));
      }),
    ).rejects.toThrow('Route POST /telemetry/readings declares the operator, but blueprint §8.1 gives it to the gateway.');
  });

  it('gates a business route of §8.1 by the table even when the route declares nothing', async () => {
    app = await buildWith(async (server) => {
      server.get('/inverters/:assetId', async (request) => ({ kind: request.principal?.kind }));
      server.post('/telemetry/readings', async (request) => ({ kind: request.principal?.kind }));
    });
    const anonymous = await app.inject({ method: 'GET', url: '/inverters/A1' });
    const gatewayOnOperator = await app.inject({
      method: 'GET',
      url: '/inverters/A1',
      headers: { authorization: 'Bearer telemetry-gateway-token' },
    });
    const operator = await app.inject({ method: 'GET', url: '/inverters/A1', headers: TENANT_A });
    const operatorOnGateway = await app.inject({ method: 'POST', url: '/telemetry/readings', headers: TENANT_A });
    expect(anonymous.statusCode).toBe(401);
    expect(gatewayOnOperator.statusCode).toBe(403);
    expect(operator.json()).toEqual({ kind: 'operator' });
    expect(operatorOnGateway.statusCode).toBe(403);
  });

  it('gates the HEAD route of a GET route like the GET route', async () => {
    app = await buildWith(async (server) => {
      server.get('/inverters/:assetId', async () => ({}));
    });
    const anonymous = await app.inject({ method: 'HEAD', url: '/inverters/A1' });
    const gateway = await app.inject({
      method: 'HEAD',
      url: '/inverters/A1',
      headers: { authorization: 'Bearer telemetry-gateway-token' },
    });
    const operator = await app.inject({ method: 'HEAD', url: '/inverters/A1', headers: TENANT_A });
    expect(anonymous.statusCode).toBe(401);
    expect(gateway.statusCode).toBe(403);
    expect(operator.statusCode).toBe(200);
  });

  it('leaves /health open', async () => {
    const server = await start();
    expect((await server.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
    expect((await server.inject({ method: 'HEAD', url: '/health' })).statusCode).toBe(200);
  });
});

describe('errors', () => {
  it('maps an AppError to its status and the one error shape', async () => {
    const response = await (await start()).inject({ method: 'GET', url: '/probe/conflict', headers: TENANT_A });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({
      code: 'SOURCE_IN_USE',
      message: 'The telemetry source ID is assigned to an inverter.',
    });
  });

  it('maps an unexpected error to 500 INTERNAL without its detail, and logs it', async () => {
    const response = await (await start()).inject({ method: 'GET', url: '/probe/crash', headers: TENANT_A });
    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({ code: 'INTERNAL', message: 'Internal error.' });
    const failure = logs.lines().find((line) => line.level === 'error');
    expect(failure).toMatchObject({ code: 'INTERNAL' });
    expect(JSON.stringify(failure)).toContain('secret detail');
  });

  it('answers an unknown route with 404 NOT_FOUND', async () => {
    const response = await (await start()).inject({ method: 'GET', url: '/_test/reset' });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ code: 'NOT_FOUND', message: 'Not found.' });
  });

  it('never logs the bearer token', async () => {
    const server = await start();
    await server.inject({
      method: 'POST',
      url: '/probe/operator',
      headers: { authorization: 'Bearer tenant-a-token' },
    });
    expect(JSON.stringify(logs.lines())).not.toContain('tenant-a-token');
  });
});

describe('operatorTenant', () => {
  it('is the tenant of an operator', () => {
    expect(operatorTenant({ kind: 'operator', tenantId: 'tenant-a' })).toBe('tenant-a');
  });

  it('refuses the gateway or no principal, which means a route was declared wrongly', () => {
    expect(() => operatorTenant({ kind: 'gateway' })).toThrow('operator principal');
    expect(() => operatorTenant(null)).toThrow('operator principal');
  });
});
