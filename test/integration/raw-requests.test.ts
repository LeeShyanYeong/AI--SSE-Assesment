/**
 * Requests as bytes on a socket (node:net), against the real server:
 *
 * - X-1: a malformed path that names an endpoint of §8.1 gets 401 or 403
 *   before 400 in every request-target form the router serves, a fragment and
 *   the absolute form included (§8.5 contract 5).
 * - X-2: a request Node's HTTP parser refuses is answered 400 INVALID_REQUEST
 *   in the one error shape with a fresh X-Request-Id and Connection: close,
 *   and logged at WARN (§8.3, §8.5 contract 3, NFR-4).
 */
import net from 'node:net';
import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createLogger } from '../../src/platform/logging/index.js';
import { createServer, type Server } from '../../src/server.js';
import { createDatabase, testConfig } from './support/db.js';

const TENANT_A = 'Bearer tenant-a-token';
const GATEWAY = 'Bearer telemetry-gateway-token';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const logLines: string[] = [];
const logStream = new Writable({
  write(chunk: Buffer, _encoding, callback) {
    logLines.push(...chunk.toString().split('\n').filter((line) => line !== ''));
    callback();
  },
});

let server: Server;
let port: number;

beforeAll(async () => {
  const url = await createDatabase('it_raw_requests');
  server = await createServer(testConfig(url, 'test'), createLogger('info', logStream), { migrationAttempts: 1 });
  await server.migrate();
  await server.app.listen({ host: '127.0.0.1', port: 0 });
  const address = server.app.server.address();
  port = typeof address === 'object' && address !== null ? address.port : 0;
  const registered = await server.app.inject({
    method: 'POST',
    url: '/plants/P-A/inverters',
    headers: { authorization: TENANT_A },
    payload: { assetId: 'A1', telemetrySourceId: 'S1' },
  });
  expect(registered.statusCode).toBe(201);
});

afterAll(async () => {
  await server.close();
});

interface RawResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/** Splits the bytes a server sent on one connection into its responses. */
function parseResponses(data: string, method: string): RawResponse[] {
  const responses: RawResponse[] = [];
  let rest = data;
  while (rest.length > 0) {
    const headEnd = rest.indexOf('\r\n\r\n');
    if (headEnd === -1) {
      throw new Error(`incomplete response: ${JSON.stringify(rest.slice(0, 200))}`);
    }
    const [statusLine = '', ...headerLines] = rest.slice(0, headEnd).split('\r\n');
    const headers: Record<string, string> = {};
    for (const line of headerLines) {
      const colon = line.indexOf(':');
      headers[line.slice(0, colon).toLowerCase()] = line.slice(colon + 1).trim();
    }
    const length = method === 'HEAD' ? 0 : Number(headers['content-length'] ?? '0');
    responses.push({
      status: Number(statusLine.split(' ')[1]),
      headers,
      body: rest.slice(headEnd + 4, headEnd + 4 + length),
    });
    rest = rest.slice(headEnd + 4 + length);
  }
  return responses;
}

/** Writes `request` as bytes and reads every response until the server closes the connection. */
function send(request: string, method = 'GET'): Promise<RawResponse[]> {
  return new Promise((resolve, reject) => {
    const socket = net.connect(port, '127.0.0.1');
    const chunks: Buffer[] = [];
    socket.setTimeout(10_000, () => {
      socket.destroy(new Error(`no close within 10 s; received ${Buffer.concat(chunks).toString().slice(0, 200)}`));
    });
    socket.on('data', (chunk: Buffer) => chunks.push(chunk));
    socket.on('error', reject);
    socket.on('close', () => {
      try {
        resolve(parseResponses(Buffer.concat(chunks).toString('latin1'), method));
      } catch (error) {
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
    socket.write(Buffer.from(request, 'latin1'));
  });
}

/** One request with `Connection: close`; the only response it gets. */
async function one(method: string, target: string, authorization?: string, body?: string): Promise<RawResponse> {
  const lines = [`${method} ${target} HTTP/1.1`, 'Host: localhost', 'Connection: close'];
  if (authorization !== undefined) {
    lines.push(`Authorization: ${authorization}`);
  }
  if (body !== undefined) {
    lines.push('Content-Type: application/json', `Content-Length: ${Buffer.byteLength(body)}`);
  }
  const responses = await send(`${lines.join('\r\n')}\r\n\r\n${body ?? ''}`, method);
  expect(responses).toHaveLength(1);
  return responses[0] as RawResponse;
}

function json(response: RawResponse): unknown {
  return JSON.parse(response.body) as unknown;
}

describe('X-1: a malformed path that names an endpoint is authenticated first, in every target form the router serves', () => {
  const targets: readonly (readonly [string, string, string | undefined])[] = [
    ['GET', '/inverters/%zz/latest#x', undefined],
    ['GET', '/inverters/%zz#x', undefined],
    ['GET', 'http://localhost/inverters/%zz', undefined],
    ['GET', 'http://localhost/inverters/%zz/latest', undefined],
    ['GET', 'http://localhost/inverters/%zz/history', undefined],
    ['GET', 'HTTP://localhost:8184/inverters/%zz?x=1', undefined],
    ['POST', 'http://localhost/inverters/%zz/replace', '{}'],
    ['POST', 'http://localhost/plants/%zz/inverters', '{}'],
    ['POST', '/plants/%zz/inverters#x', '{}'],
    ['HEAD', 'http://localhost/inverters/%zz', undefined],
  ];

  it.each(targets)('%s %s without a token is 401 UNAUTHENTICATED with a Bearer challenge', async (method, target, body) => {
    const response = await one(method, target, undefined, body);
    expect(response.status).toBe(401);
    expect(response.headers['www-authenticate']).toBe('Bearer');
    expect(response.headers['x-request-id']).toMatch(UUID);
    if (method !== 'HEAD') {
      expect(json(response)).toEqual({ code: 'UNAUTHENTICATED', message: 'A valid bearer token is required.' });
    }
  });

  it.each(targets)('%s %s with an unknown token is 401', async (method, target, body) => {
    expect((await one(method, target, 'Bearer nope', body)).status).toBe(401);
  });

  it.each(targets)('%s %s with the gateway token is 403 FORBIDDEN', async (method, target, body) => {
    const response = await one(method, target, GATEWAY, body);
    expect(response.status).toBe(403);
    expect(response.headers['www-authenticate']).toBeUndefined();
    if (method !== 'HEAD') {
      expect(json(response)).toEqual({ code: 'FORBIDDEN', message: 'This identity may not call this endpoint.' });
    }
  });

  it.each(targets)('%s %s with an operator token is 400 INVALID_REQUEST', async (method, target, body) => {
    const response = await one(method, target, TENANT_A, body);
    expect(response.status).toBe(400);
    if (method !== 'HEAD') {
      expect(json(response)).toMatchObject({ code: 'INVALID_REQUEST' });
    }
  });

  it('serves the same forms when the path is well formed', async () => {
    expect((await one('GET', '/inverters/A1/latest#x', TENANT_A)).status).toBe(200);
    expect((await one('GET', 'http://localhost/inverters/A1', TENANT_A)).status).toBe(200);
    expect((await one('GET', 'http://localhost/inverters/A1', undefined)).status).toBe(401);
  });

  it('answers the absolute form with a fragment 400 for any caller: the router serves no such target', async () => {
    expect((await one('GET', 'http://localhost/inverters/A1#x', TENANT_A)).status).toBe(400);
    expect((await one('GET', 'http://localhost/inverters/%zz#x', undefined)).status).toBe(400);
  });
});

describe('X-2: a request the HTTP parser refuses is 400 INVALID_REQUEST in the one error shape', () => {
  const cases: readonly (readonly [string, string, string, string])[] = [
    [
      'an oversized header',
      `GET /health HTTP/1.1\r\nHost: localhost\r\nX-Pad: ${'a'.repeat(20_000)}\r\n\r\n`,
      'HPE_HEADER_OVERFLOW',
      'aaaa',
    ],
    [
      'a header far over the limit',
      `GET /health HTTP/1.1\r\nHost: localhost\r\nX-Pad: ${'b'.repeat(100_000)}\r\n\r\n`,
      'HPE_HEADER_OVERFLOW',
      'bbbb',
    ],
    ['a garbage request line', 'GARBAGE\r\n\r\n', 'HPE_INVALID_METHOD', 'GARBAGE'],
    [
      'Content-Length together with Transfer-Encoding',
      `POST /telemetry/readings HTTP/1.1\r\nHost: localhost\r\nAuthorization: ${GATEWAY}\r\nContent-Type: application/json\r\nContent-Length: 4\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n`,
      'HPE_INVALID_TRANSFER_ENCODING',
      'chunked',
    ],
    ['a NUL byte in a header value', 'GET /health HTTP/1.1\r\nHost: localhost\r\nX-A: a\u0000b\r\n\r\n', 'HPE_INVALID_HEADER_TOKEN', 'X-A'],
    ['a control character in the request target', 'GET /hea\u0001lth HTTP/1.1\r\nHost: localhost\r\n\r\n', 'HPE_INVALID_URL', 'hea'],
    ['a request target without a leading slash', 'GET inverters/%zz HTTP/1.1\r\nHost: localhost\r\n\r\n', 'HPE_INVALID_URL', 'inverters'],
  ];

  it.each(cases)('%s', async (_label, request, parserCode, echo) => {
    const responses = await send(request);
    expect(responses).toHaveLength(1);
    const [response] = responses as [RawResponse];
    expect(response.status).toBe(400);
    expect(response.headers['content-type']).toMatch(/^application\/json/);
    expect(response.headers.connection).toBe('close');
    const requestId = response.headers['x-request-id'] ?? '';
    expect(requestId).toMatch(UUID);
    const body = json(response) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['code', 'message']);
    expect(body.code).toBe('INVALID_REQUEST');
    expect(body.message).not.toContain(echo);
    const logged = logLines.map((line) => JSON.parse(line) as Record<string, unknown>).find((line) => line.reqId === requestId);
    expect(logged).toMatchObject({ level: 'warn', parserCode, code: 'INVALID_REQUEST' });
  });

  it('gives each refused request a fresh request ID, never the one the client sent', async () => {
    const first = await send('GARBAGE\r\nX-Request-Id: mine\r\n\r\n');
    const second = await send('GARBAGE\r\nX-Request-Id: mine\r\n\r\n');
    const ids = [first[0]?.headers['x-request-id'], second[0]?.headers['x-request-id']];
    expect(ids[0]).toMatch(UUID);
    expect(ids[1]).toMatch(UUID);
    expect(ids[0]).not.toBe(ids[1]);
  });

  it('a Content-Length shorter than the body: the body as cut gets its answer first, the rest is refused and logged', async () => {
    const before = logLines.length;
    const responses = await send(
      `POST /telemetry/readings HTTP/1.1\r\nHost: localhost\r\nAuthorization: ${GATEWAY}\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{"a":1}`,
    );
    // The request as cut ('{"') is malformed JSON. Its answer is not lost to
    // the refusal of the bytes after it; Node.js closes the connection after
    // it. Should the bytes arrive in two reads, the refusal gets its own answer.
    expect(responses.length).toBeGreaterThanOrEqual(1);
    expect(responses.length).toBeLessThanOrEqual(2);
    expect(json(responses[0] as RawResponse)).toEqual({
      code: 'INVALID_REQUEST',
      message: "Body is not valid JSON but content-type is set to 'application/json'",
    });
    for (const response of responses) {
      expect(response.status).toBe(400);
      expect(json(response)).toMatchObject({ code: 'INVALID_REQUEST' });
      expect(response.headers['x-request-id']).toMatch(UUID);
    }
    expect(responses.at(-1)?.headers.connection).toBe('close');
    const refusals = logLines
      .slice(before)
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((line) => line.message === 'request refused by the HTTP parser');
    expect(refusals).toEqual([expect.objectContaining({ level: 'warn', parserCode: 'HPE_INVALID_METHOD' })]);
  });

  it('a missing Host header on HTTP/1.1 is 400 INVALID_REQUEST in the one shape, before authentication', async () => {
    for (const target of ['/health', '/inverters/A1']) {
      const responses = await send(`GET ${target} HTTP/1.1\r\n\r\n`);
      expect(responses).toHaveLength(1);
      const [response] = responses as [RawResponse];
      expect(response.status).toBe(400);
      expect(response.headers['content-type']).toMatch(/^application\/json/);
      expect(response.headers.connection).toBe('close');
      expect(response.headers['x-request-id']).toMatch(UUID);
      expect(json(response)).toEqual({ code: 'INVALID_REQUEST', message: 'The Host header is required.' });
      const logged = logLines
        .map((line) => JSON.parse(line) as Record<string, unknown>)
        .find((line) => line.reqId === response.headers['x-request-id'] && line.level === 'warn');
      expect(logged).toMatchObject({ code: 'INVALID_REQUEST' });
    }
  });

  it('an empty Host header on HTTP/1.1 is served, as Node.js served it (RFC 9112 §3.2 allows it)', async () => {
    const [response] = (await send('GET /health HTTP/1.1\r\nHost:\r\nConnection: close\r\n\r\n')) as [RawResponse];
    expect(response.status).toBe(200);
  });

  it('HTTP/1.0 needs no Host header, as before', async () => {
    const [response] = (await send('GET /health HTTP/1.0\r\n\r\n')) as [RawResponse];
    expect(response.status).toBe(200);
  });

  it('the app still serves requests afterwards', async () => {
    expect((await one('GET', '/health')).status).toBe(200);
    expect((await one('GET', '/inverters/A1', TENANT_A)).status).toBe(200);
  });
});
