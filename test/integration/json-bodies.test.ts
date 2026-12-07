/**
 * JSON bodies as sent, against a real PostgreSQL:
 *
 * - X-3: `powerWatts` is judged on its literal; a fraction or a tiny value that
 *   JSON parsing rounds to a whole double is 400 INVALID_REQUEST and stores
 *   nothing; an accepted literal is stored exactly; a duplicate is compared
 *   with the exact value (§8.2, Flow B contract 6).
 * - X-4: a `__proto__` or `constructor` key is an unknown field: ignored, the
 *   request proceeds, and no prototype changes (§8.2).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createLogger } from '../../src/platform/logging/index.js';
import { createServer, type Server } from '../../src/server.js';
import { createDatabase, testConfig } from './support/db.js';

const TENANT_A = { authorization: 'Bearer tenant-a-token', 'content-type': 'application/json' };
const GATEWAY = { authorization: 'Bearer telemetry-gateway-token', 'content-type': 'application/json' };
const POWER_MESSAGE = 'powerWatts must be a whole number of watts from 0 to 1000000000000.';

let server: Server;

beforeAll(async () => {
  const url = await createDatabase('it_json_bodies');
  server = await createServer(testConfig(url, 'test'), createLogger('silent'), { migrationAttempts: 1 });
  await server.migrate();
});

afterAll(async () => {
  await server.close();
});

async function pin(now: string): Promise<void> {
  expect((await server.app.inject({ method: 'PUT', url: '/_test/clock', payload: { now } })).statusCode).toBe(200);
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
});

/** A reading of S1 whose powerWatts is the given JSON text, sent byte for byte. */
function reading(eventId: string, powerWattsLiteral: string, extra = ''): string {
  return `{"telemetrySourceId":"S1","eventId":"${eventId}","measuredAt":"2026-01-15T10:08:00Z"${extra},"powerWatts":${powerWattsLiteral}}`;
}

async function post(url: string, headers: Record<string, string>, payload: string) {
  return server.app.inject({ method: 'POST', url, headers, payload });
}

async function stored(eventId: string): Promise<string[]> {
  const { rows } = await server.pool.query<{ power_watts: string }>(
    'SELECT power_watts::text AS power_watts FROM telemetry_readings WHERE event_id = $1',
    [eventId],
  );
  return rows.map((row) => row.power_watts);
}

function polluted(): unknown {
  return (Object.prototype as Record<string, unknown>).polluted;
}

describe('X-3: powerWatts is judged on the literal as sent', () => {
  it.each([
    '4000.0000000000001',
    '999999999999.99999',
    '1000000000000.0000001',
    '1e-400',
    '-1e-400',
    '-0.0000000000000000000000000001e-300',
    '1.5',
    '-1',
    '1e13',
    '1e400',
  ])('%s is 400 INVALID_REQUEST and stores nothing', async (literal) => {
    const response = await post('/telemetry/readings', GATEWAY, reading('e1', literal));
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ code: 'INVALID_REQUEST', message: POWER_MESSAGE });
    expect(await stored('e1')).toEqual([]);
  });

  it.each([
    ['0', '0'],
    ['-0', '0'],
    ['40000', '40000'],
    ['40000.0', '40000'],
    ['4e4', '40000'],
    ['1e12', '1000000000000'],
    ['999999999999', '999999999999'],
  ])('%s is accepted and stored as exactly %s', async (literal, exact) => {
    const response = await post('/telemetry/readings', GATEWAY, reading('e1', literal));
    expect(response.statusCode).toBe(201);
    expect(await stored('e1')).toEqual([exact]);
  });

  it('compares a duplicate with the exact value', async () => {
    expect((await post('/telemetry/readings', GATEWAY, reading('e1', '40000'))).statusCode).toBe(201);
    const same = await post('/telemetry/readings', GATEWAY, reading('e1', '4.0e4'));
    expect(same.statusCode).toBe(200);
    expect(same.json()).toMatchObject({ result: 'DUPLICATE' });
    const fraction = await post('/telemetry/readings', GATEWAY, reading('e1', '40000.0000000000001'));
    expect(fraction.statusCode).toBe(400);
    const other = await post('/telemetry/readings', GATEWAY, reading('e1', '40001'));
    expect(other.statusCode).toBe(200);
    expect(await stored('e1')).toEqual(['40000']);
  });

  it('takes the last of duplicate powerWatts keys, as before', async () => {
    const lastWhole = await post('/telemetry/readings', GATEWAY, reading('e1', '4000', ',"powerWatts":4000.5'));
    expect(lastWhole.statusCode).toBe(201);
    expect(await stored('e1')).toEqual(['4000']);
    const lastFraction = await post(
      '/telemetry/readings',
      GATEWAY,
      `{"telemetrySourceId":"S1","eventId":"e2","measuredAt":"2026-01-15T10:08:00Z","powerWatts":4000,"powerWatts":4000.5}`,
    );
    expect(lastFraction.statusCode).toBe(400);
    expect(await stored('e2')).toEqual([]);
  });

  it('ignores a powerWatts nested in an unknown field', async () => {
    const response = await post('/telemetry/readings', GATEWAY, reading('e1', '7', ',"meta":{"powerWatts":1.5}'));
    expect(response.statusCode).toBe(201);
    expect(await stored('e1')).toEqual(['7']);
  });
});

describe('X-4: __proto__ and constructor keys are unknown fields', () => {
  it.each([
    ['__proto__', '"__proto__":{"polluted":true}'],
    ['__proto__ written with escapes', '"\\u005f_proto__":{"polluted":true}'],
    ['constructor.prototype', '"constructor":{"prototype":{"polluted":true}}'],
  ])('registration with %s proceeds', async (_label, member) => {
    const response = await post('/plants/P-A/inverters', TENANT_A, `{"assetId":"X1","telemetrySourceId":"SX1",${member}}`);
    expect(response.statusCode).toBe(201);
    expect(response.json()).toMatchObject({ assetId: 'X1', telemetrySourceId: 'SX1' });
    expect(polluted()).toBeUndefined();
  });

  it('replacement with __proto__ and constructor proceeds', async () => {
    const response = await post(
      '/inverters/A1/replace',
      TENANT_A,
      '{"newTelemetrySourceId":"S2","__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}',
    );
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ previousTelemetrySourceId: 'S1', telemetrySourceId: 'S2' });
    expect(polluted()).toBeUndefined();
  });

  it.each([
    ['__proto__ null', ',"__proto__":null'],
    ['__proto__ object', ',"__proto__":{"polluted":true}'],
    ['constructor.prototype', ',"constructor":{"prototype":{"polluted":true}}'],
  ])('a reading with %s is accepted', async (_label, extra) => {
    const response = await post('/telemetry/readings', GATEWAY, reading('e1', '1', extra));
    expect(response.statusCode).toBe(201);
    expect(await stored('e1')).toEqual(['1']);
    expect(polluted()).toBeUndefined();
  });

  it('a field inside __proto__ does not count as a field of the body', async () => {
    const response = await post('/plants/P-A/inverters', TENANT_A, '{"__proto__":{"assetId":"X9"},"telemetrySourceId":"SX9"}');
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({ code: 'INVALID_REQUEST', message: 'assetId is required.' });
    const { rows } = await server.pool.query("SELECT 1 FROM inverter_assets WHERE asset_id = 'X9'");
    expect(rows).toEqual([]);
  });
});
