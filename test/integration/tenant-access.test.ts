/**
 * Tenant isolation and authentication (M4) against a real PostgreSQL:
 * another tenant's asset is 404 NOT_FOUND on every operator endpoint and
 * nothing changes (ADR-008, §8.5 contract 2, E-7); the identity kind of every
 * endpoint of §8.1 (401 / 403, E-26); and the order authentication ->
 * validation -> lookup on the replacement endpoint (§8.5 contract 5).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from '../../src/platform/logging/index.js';
import { createServer, type Server } from '../../src/server.js';
import { createDatabase, testConfig } from './support/db.js';

const logger = createLogger('silent');
const TENANT_A = { authorization: 'Bearer tenant-a-token' };
const TENANT_B = { authorization: 'Bearer tenant-b-token' };
const GATEWAY = { authorization: 'Bearer telemetry-gateway-token' };
const FORGED = { authorization: 'Bearer forged' };

let server: Server;

beforeAll(async () => {
  const url = await createDatabase('it_tenant_access');
  server = await createServer(testConfig(url, 'test'), logger, { migrationAttempts: 1 });
  await server.migrate();
});

afterAll(async () => {
  await server.close();
});

async function pin(now: string): Promise<void> {
  const pinned = await server.app.inject({ method: 'PUT', url: '/_test/clock', payload: { now } });
  expect(pinned.statusCode).toBe(200);
}

beforeEach(async () => {
  expect((await server.app.inject({ method: 'POST', url: '/_test/reset' })).statusCode).toBe(204);
  await pin('2026-01-15T10:00:00Z');
  const registered = await server.app.inject({
    method: 'POST',
    url: '/plants/P-A/inverters',
    headers: TENANT_A,
    payload: { assetId: 'A1', telemetrySourceId: 'S1' },
  });
  expect(registered.statusCode).toBe(201);
  await pin('2026-01-15T10:09:00Z');
  const reading = await server.app.inject({
    method: 'POST',
    url: '/telemetry/readings',
    headers: GATEWAY,
    payload: { telemetrySourceId: 'S1', eventId: 'e1', measuredAt: '2026-01-15T10:08:00Z', powerWatts: 40000 },
  });
  expect(reading.statusCode).toBe(201);
});

/** Every row of the tables a request could change, for "nothing changed". */
async function snapshot(): Promise<unknown[]> {
  const tables = ['inverter_assets', 'telemetry_source_assignments', 'telemetry_readings'];
  const result: unknown[] = [];
  for (const table of tables) {
    const { rows } = await server.pool.query(`SELECT * FROM ${table} ORDER BY id`);
    result.push(rows);
  }
  return result;
}

const NOT_FOUND = { code: 'NOT_FOUND', message: 'Not found.' };

describe('another tenant\'s asset is 404 NOT_FOUND, never 403 (ADR-008)', () => {
  it.each(['/inverters/A1', '/inverters/A1/latest', '/inverters/A1/history'])(
    'GET %s as Tenant B is 404 and the same request as Tenant A is 200',
    async (path) => {
      const denied = await server.app.inject({ method: 'GET', url: path, headers: TENANT_B });
      expect(denied.statusCode).toBe(404);
      expect(denied.json()).toEqual(NOT_FOUND);
      const allowed = await server.app.inject({ method: 'GET', url: path, headers: TENANT_A });
      expect(allowed.statusCode).toBe(200);
    },
  );

  it('answers another tenant\'s asset exactly like an asset that does not exist', async () => {
    for (const path of ['/inverters/A1', '/inverters/A1/latest', '/inverters/A1/history']) {
      const other = await server.app.inject({ method: 'GET', url: path, headers: TENANT_B });
      const missing = await server.app.inject({ method: 'GET', url: path.replace('A1', 'NOPE'), headers: TENANT_A });
      expect(other.statusCode).toBe(missing.statusCode);
      expect(other.json()).toEqual(missing.json());
    }
  });

  it('a replacement by Tenant B is 404 and changes nothing (E-7)', async () => {
    await pin('2026-01-15T10:21:00Z');
    const before = await snapshot();
    const denied = await server.app.inject({
      method: 'POST',
      url: '/inverters/A1/replace',
      headers: TENANT_B,
      payload: { newTelemetrySourceId: 'S4' },
    });
    expect(denied.statusCode).toBe(404);
    expect(denied.json()).toEqual(NOT_FOUND);
    expect(await snapshot()).toEqual(before);
  });

  it('a replacement of an asset that does not exist is 404 and changes nothing', async () => {
    const before = await snapshot();
    const denied = await server.app.inject({
      method: 'POST',
      url: '/inverters/NOPE/replace',
      headers: TENANT_A,
      payload: { newTelemetrySourceId: 'S4' },
    });
    expect(denied.statusCode).toBe(404);
    expect(denied.json()).toEqual(NOT_FOUND);
    expect(await snapshot()).toEqual(before);
  });

  it('registering under another tenant\'s plant is 404 and stores nothing', async () => {
    const before = await snapshot();
    const denied = await server.app.inject({
      method: 'POST',
      url: '/plants/P-A/inverters',
      headers: TENANT_B,
      payload: { assetId: 'B1', telemetrySourceId: 'S9' },
    });
    expect(denied.statusCode).toBe(404);
    expect(denied.json()).toEqual(NOT_FOUND);
    expect(await snapshot()).toEqual(before);
  });

  it('Tenant B can use its own plant and sees only its own asset with the same ID', async () => {
    const registered = await server.app.inject({
      method: 'POST',
      url: '/plants/P-B/inverters',
      headers: TENANT_B,
      payload: { assetId: 'A1', telemetrySourceId: 'S7' },
    });
    expect(registered.statusCode).toBe(201);
    const details = await server.app.inject({ method: 'GET', url: '/inverters/A1', headers: TENANT_B });
    expect(details.json()).toMatchObject({ assetId: 'A1', plantId: 'P-B', telemetrySourceId: 'S7' });
    const history = await server.app.inject({ method: 'GET', url: '/inverters/A1/history', headers: TENANT_B });
    expect(history.json()).toEqual({ assetId: 'A1', readings: [] });
    const latest = await server.app.inject({ method: 'GET', url: '/inverters/A1/latest', headers: TENANT_B });
    expect(latest.json()).toMatchObject({ telemetrySourceId: 'S7', status: 'NO_READING' });
    const tenantA = await server.app.inject({ method: 'GET', url: '/inverters/A1', headers: TENANT_A });
    expect(tenantA.json()).toMatchObject({ plantId: 'P-A', telemetrySourceId: 'S1' });
  });
});

describe('identity kind per endpoint (§4.5 contract 4, §8.1, E-26)', () => {
  const OPERATOR_ENDPOINTS = [
    ['POST', '/plants/P-A/inverters'],
    ['GET', '/inverters/A1'],
    ['GET', '/inverters/A1/latest'],
    ['GET', '/inverters/A1/history'],
    ['POST', '/inverters/A1/replace'],
  ] as const;
  const EVERY_ENDPOINT = [...OPERATOR_ENDPOINTS, ['POST', '/telemetry/readings']] as const;

  it.each(EVERY_ENDPOINT)('%s %s without a token is 401 UNAUTHENTICATED with a Bearer challenge', async (method, url) => {
    const response = await server.app.inject({ method, url, ...(method === 'POST' ? { payload: {} } : {}) });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toEqual({ code: 'UNAUTHENTICATED', message: 'A valid bearer token is required.' });
    expect(response.headers['www-authenticate']).toBe('Bearer');
  });

  it.each(EVERY_ENDPOINT)('%s %s with an unknown token is 401', async (method, url) => {
    const response = await server.app.inject({
      method,
      url,
      headers: FORGED,
      ...(method === 'POST' ? { payload: {} } : {}),
    });
    expect(response.statusCode).toBe(401);
    expect(response.json()).toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it.each(OPERATOR_ENDPOINTS)('%s %s with the gateway token is 403 FORBIDDEN', async (method, url) => {
    const response = await server.app.inject({
      method,
      url,
      headers: GATEWAY,
      ...(method === 'POST' ? { payload: {} } : {}),
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toEqual({ code: 'FORBIDDEN', message: 'This identity may not call this endpoint.' });
  });

  it.each([TENANT_A, TENANT_B])('POST /telemetry/readings with an operator token is 403 and stores nothing', async (headers) => {
    const before = await snapshot();
    const response = await server.app.inject({
      method: 'POST',
      url: '/telemetry/readings',
      headers,
      payload: { telemetrySourceId: 'S1', eventId: 'e9', measuredAt: '2026-01-15T10:09:00Z', powerWatts: 99000 },
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ code: 'FORBIDDEN' });
    expect(await snapshot()).toEqual(before);
  });

  it.each(['/inverters/A1', '/inverters/A1/latest', '/inverters/A1/history'])(
    'HEAD %s is gated like GET',
    async (url) => {
      expect((await server.app.inject({ method: 'HEAD', url })).statusCode).toBe(401);
      expect((await server.app.inject({ method: 'HEAD', url, headers: GATEWAY })).statusCode).toBe(403);
      expect((await server.app.inject({ method: 'HEAD', url, headers: TENANT_B })).statusCode).toBe(404);
      expect((await server.app.inject({ method: 'HEAD', url, headers: TENANT_A })).statusCode).toBe(200);
    },
  );

  it('GET /health needs no token', async () => {
    expect((await server.app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
  });
});

describe('POST /inverters/{assetId}/replace: authentication, then validation, then lookup (§8.5 contract 5)', () => {
  it('authenticates before it validates: 401 and 403 for a malformed body and path', async () => {
    for (const [headers, status] of [
      [{}, 401],
      [FORGED, 401],
      [GATEWAY, 403],
    ] as const) {
      const badBody = await server.app.inject({
        method: 'POST',
        url: '/inverters/A1/replace',
        headers: { ...headers, 'content-type': 'application/json' },
        payload: '{not json',
      });
      expect(badBody.statusCode).toBe(status);
      const badPath = await server.app.inject({
        method: 'POST',
        url: '/inverters/bad%20id/replace',
        headers,
        payload: {},
      });
      expect(badPath.statusCode).toBe(status);
    }
  });

  it.each([
    ['no body field', {}],
    ['a null source', { newTelemetrySourceId: null }],
    ['an empty source', { newTelemetrySourceId: '' }],
    ['a source with a space', { newTelemetrySourceId: 'S 4' }],
    ['a source of 65 characters', { newTelemetrySourceId: 'S'.repeat(65) }],
    ['a number', { newTelemetrySourceId: 4 }],
    ['the field name of the register body', { telemetrySourceId: 'S4' }],
  ])('refuses %s with 400 before the asset is looked up, even another tenant\'s asset', async (_label, payload) => {
    for (const [url, headers] of [
      ['/inverters/A1/replace', TENANT_A],
      ['/inverters/A1/replace', TENANT_B],
      ['/inverters/NOPE/replace', TENANT_A],
    ] as const) {
      const response = await server.app.inject({ method: 'POST', url, headers, payload });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ code: 'INVALID_REQUEST' });
    }
  });

  it('refuses a malformed asset ID with 400 before the lookup', async () => {
    for (const url of ['/inverters/bad%20id/replace', `/inverters/${'A'.repeat(65)}/replace`]) {
      const response = await server.app.inject({
        method: 'POST',
        url,
        headers: TENANT_B,
        payload: { newTelemetrySourceId: 'S4' },
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ code: 'INVALID_REQUEST' });
    }
  });

  it('refuses a body that is not JSON with 400 for an operator', async () => {
    const response = await server.app.inject({
      method: 'POST',
      url: '/inverters/A1/replace',
      headers: { ...TENANT_A, 'content-type': 'application/json' },
      payload: '{not json',
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'INVALID_REQUEST' });
  });
});
