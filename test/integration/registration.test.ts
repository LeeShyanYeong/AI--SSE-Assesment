/**
 * Flow A (blueprint §6) against a real PostgreSQL: registration in one
 * transaction, 409 codes from the pre-checks and from a lost race (contract 3),
 * tenant scoping (ADR-008), and the order auth -> validation -> lookup (§8.5
 * contract 5). Also the details endpoint and the thin form of latest.
 */
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectionConfig } from '../../src/platform/db/index.js';
import { createLogger } from '../../src/platform/logging/index.js';
import { createServer, type Server } from '../../src/server.js';
import { createDatabase, testConfig } from './support/db.js';

const logger = createLogger('silent');
const TENANT_A = { authorization: 'Bearer tenant-a-token' };
const TENANT_B = { authorization: 'Bearer tenant-b-token' };
const GATEWAY = { authorization: 'Bearer telemetry-gateway-token' };

let server: Server;
let url: string;

beforeAll(async () => {
  url = await createDatabase('it_registration');
  server = await createServer(testConfig(url, 'test'), logger, { migrationAttempts: 1 });
  await server.migrate();
});

afterAll(async () => {
  await server.close();
});

beforeEach(async () => {
  expect((await server.app.inject({ method: 'POST', url: '/_test/reset' })).statusCode).toBe(204);
  const pinned = await server.app.inject({
    method: 'PUT',
    url: '/_test/clock',
    payload: { now: '2026-01-15T10:00:00.123456Z' },
  });
  expect(pinned.statusCode).toBe(200);
});

function register(headers: Record<string, string>, plant: string, body: unknown) {
  return server.app.inject({ method: 'POST', url: `/plants/${plant}/inverters`, headers, payload: body as object });
}

async function count(table: string): Promise<number> {
  const { rows } = await server.pool.query<{ n: string }>(`SELECT count(*) AS n FROM ${table}`);
  return Number(rows[0]?.n);
}

describe('POST /plants/{plantId}/inverters', () => {
  it('creates the asset and its first assignment [now, open) and answers 201 with Location', async () => {
    const response = await register(TENANT_A, 'P-A', { assetId: 'A1', telemetrySourceId: 'S1' });
    expect(response.statusCode).toBe(201);
    expect(response.headers.location).toBe('/inverters/A1');
    expect(response.headers['x-request-id']).toBeTruthy();
    expect(response.json()).toEqual({
      assetId: 'A1',
      plantId: 'P-A',
      telemetrySourceId: 'S1',
      assignedFrom: '2026-01-15T10:00:00.123456Z',
    });
    const { rows } = await server.pool.query(
      `SELECT x.tenant_id, x.plant_id, x.asset_id, x.registered_at, a.telemetry_source_id, a.valid_from, a.valid_to
       FROM inverter_assets x JOIN telemetry_source_assignments a ON a.asset_pk = x.id`,
    );
    expect(rows).toEqual([
      {
        tenant_id: 'tenant-a',
        plant_id: 'P-A',
        asset_id: 'A1',
        registered_at: '2026-01-15 10:00:00.123456+00',
        telemetry_source_id: 'S1',
        valid_from: '2026-01-15 10:00:00.123456+00',
        valid_to: null,
      },
    ]);
  });

  it('ignores unknown fields', async () => {
    const response = await register(TENANT_A, 'P-A', { assetId: 'A1', telemetrySourceId: 'S1', extra: 1 });
    expect(response.statusCode).toBe(201);
  });

  it.each([
    ['A1', 'S2', 'ASSET_ID_TAKEN'],
    ['A2', 'S1', 'SOURCE_IN_USE'],
    ['A1', 'S1', 'ASSET_ID_TAKEN'],
  ])('refuses %s with %s after A1/S1 with 409 %s, and changes nothing', async (asset, source, code) => {
    expect((await register(TENANT_A, 'P-A', { assetId: 'A1', telemetrySourceId: 'S1' })).statusCode).toBe(201);
    const response = await register(TENANT_A, 'P-A', { assetId: asset, telemetrySourceId: source });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code });
    expect(await count('inverter_assets')).toBe(1);
    expect(await count('telemetry_source_assignments')).toBe(1);
  });

  it('treats source IDs as global: another tenant cannot use S1 while it is active', async () => {
    await register(TENANT_A, 'P-A', { assetId: 'A1', telemetrySourceId: 'S1' });
    const response = await register(TENANT_B, 'P-B', { assetId: 'B1', telemetrySourceId: 'S1' });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: 'SOURCE_IN_USE' });
  });

  describe('a retired source (ADR-003, E-28, E-33)', () => {
    /** A1 held S1 from 09:00 until `retiredAt`, then S2: S1 is retired. */
    async function a1RetiredS1At(retiredAt: string): Promise<void> {
      await server.pool.query(
        `WITH asset AS (
           INSERT INTO inverter_assets (tenant_id, plant_id, asset_id, registered_at)
           VALUES ('tenant-a', 'P-A', 'A1', '2026-01-15T09:00:00Z') RETURNING tenant_id, id)
         INSERT INTO telemetry_source_assignments (tenant_id, asset_pk, telemetry_source_id, valid_from, valid_to)
         SELECT tenant_id, id, 'S1', '2026-01-15T09:00:00Z'::timestamptz, $1::timestamptz FROM asset
         UNION ALL
         SELECT tenant_id, id, 'S2', $1::timestamptz, NULL FROM asset`,
        [retiredAt],
      );
    }

    async function windowsOf(source: string) {
      const { rows } = await server.pool.query<{ asset_id: string; tenant_id: string; valid_from: string; valid_to: string | null }>(
        `SELECT a.asset_id, s.tenant_id, s.valid_from, s.valid_to
         FROM telemetry_source_assignments s JOIN inverter_assets a ON a.id = s.asset_pk
         WHERE s.telemetry_source_id = $1 ORDER BY s.valid_from`,
        [source],
      );
      return rows;
    }

    it.each([
      ['the same tenant', TENANT_A, 'P-A', 'A2', 'tenant-a'],
      ['another tenant', TENANT_B, 'P-B', 'B1', 'tenant-b'],
    ])('can be registered again by %s; its earlier window is unchanged', async (_who, headers, plant, asset, tenant) => {
      await a1RetiredS1At('2026-01-15T09:30:00Z');
      const response = await register(headers, plant, { assetId: asset, telemetrySourceId: 'S1' });
      expect(response.statusCode).toBe(201);
      expect(response.json()).toEqual({
        assetId: asset,
        plantId: plant,
        telemetrySourceId: 'S1',
        assignedFrom: '2026-01-15T10:00:00.123456Z',
      });
      expect(await windowsOf('S1')).toEqual([
        { asset_id: 'A1', tenant_id: 'tenant-a', valid_from: '2026-01-15 09:00:00+00', valid_to: '2026-01-15 09:30:00+00' },
        { asset_id: asset, tenant_id: tenant, valid_from: '2026-01-15 10:00:00.123456+00', valid_to: null },
      ]);
    });

    it('can be registered at the very instant it was retired: the windows touch', async () => {
      await a1RetiredS1At('2026-01-15T10:00:00.123456Z');
      expect((await register(TENANT_B, 'P-B', { assetId: 'B1', telemetrySourceId: 'S1' })).statusCode).toBe(201);
    });

    it('is refused with 409 SOURCE_IN_USE while its last window ends after now (the clock moved backwards), storing nothing', async () => {
      await a1RetiredS1At('2026-01-15T10:00:00.123457Z');
      const response = await register(TENANT_B, 'P-B', { assetId: 'B1', telemetrySourceId: 'S1' });
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ code: 'SOURCE_IN_USE' });
      // Rolled back as a whole: no asset B1 without an assignment.
      expect(await count('inverter_assets')).toBe(1);
      expect(await windowsOf('S1')).toHaveLength(1);
    });
  });

  it('allows the same asset ID in another tenant', async () => {
    await register(TENANT_A, 'P-A', { assetId: 'A1', telemetrySourceId: 'S1' });
    expect((await register(TENANT_B, 'P-B', { assetId: 'A1', telemetrySourceId: 'S2' })).statusCode).toBe(201);
  });

  it('answers 404 NOT_FOUND for another tenant\'s plant and for an unknown plant, storing nothing', async () => {
    for (const plant of ['P-B', 'NOPE']) {
      const response = await register(TENANT_A, plant, { assetId: 'A1', telemetrySourceId: 'S1' });
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ code: 'NOT_FOUND', message: 'Not found.' });
    }
    expect(await count('inverter_assets')).toBe(0);
  });

  it('checks the plant before the asset ID and the source', async () => {
    await register(TENANT_B, 'P-B', { assetId: 'A1', telemetrySourceId: 'S1' });
    const response = await register(TENANT_B, 'P-A', { assetId: 'A1', telemetrySourceId: 'S1' });
    expect(response.statusCode).toBe(404);
  });

  it.each([
    ['an empty body', {}],
    ['a missing source', { assetId: 'A1' }],
    ['a bad asset ID', { assetId: 'A 1', telemetrySourceId: 'S1' }],
    ['a 65-character source', { assetId: 'A1', telemetrySourceId: 'S'.repeat(65) }],
    ['a numeric asset ID', { assetId: 1, telemetrySourceId: 'S1' }],
  ])('refuses %s with 400 INVALID_REQUEST before looking up the plant', async (_name, body) => {
    const response = await register(TENANT_A, 'NOPE', body);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'INVALID_REQUEST' });
  });

  it('refuses a plant ID that breaks the identifier rule with 400, even a long one', async () => {
    for (const plant of ['P%20A', 'P'.repeat(65), 'P'.repeat(150)]) {
      const response = await register(TENANT_A, plant, { assetId: 'A1', telemetrySourceId: 'S1' });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ code: 'INVALID_REQUEST' });
    }
  });

  it('authenticates before it validates: 401 without a token, 403 for the gateway', async () => {
    const anonymous = await register({}, 'NOPE', {});
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.json()).toMatchObject({ code: 'UNAUTHENTICATED' });
    const gateway = await register(GATEWAY, 'P-A', { assetId: 'A1', telemetrySourceId: 'S1' });
    expect(gateway.statusCode).toBe(403);
    expect(gateway.json()).toMatchObject({ code: 'FORBIDDEN' });
    expect(await count('inverter_assets')).toBe(0);
  });

  describe('a constraint violation from a race maps to the pre-check\'s code (Flow A contract 3)', () => {
    /**
     * Another transaction inserts the conflicting row and holds it uncommitted,
     * so the registration's pre-check cannot see it and its INSERT waits on the
     * unique index. When the other transaction commits, the INSERT fails 23505.
     */
    async function raceAgainst(conflictingSql: string, body: object) {
      const rival = new pg.Client(connectionConfig(url));
      await rival.connect();
      try {
        await rival.query('BEGIN');
        await rival.query(conflictingSql);
        const pending = register(TENANT_A, 'P-A', body);
        // Wait (bounded) until the registration is blocked on the rival's uncommitted row.
        // Polled from the pool, not the rival: pg_stat_activity is a snapshot per transaction.
        for (let attempt = 0; ; attempt += 1) {
          const { rows } = await server.pool.query<{ n: string }>(
            `SELECT count(*) AS n FROM pg_stat_activity
             WHERE wait_event_type = 'Lock' AND query LIKE '%INSERT INTO%' AND datname = current_database()`,
          );
          if (Number(rows[0]?.n) > 0) {
            break;
          }
          if (attempt >= 500) {
            const activity = await server.pool.query(
              `SELECT state, wait_event_type, wait_event, query FROM pg_stat_activity WHERE datname = current_database()`,
            );
            throw new Error(`The registration never blocked: ${JSON.stringify(activity.rows)}`);
          }
          await new Promise((resolve) => setTimeout(resolve, 10));
        }
        await rival.query('COMMIT');
        return await pending;
      } finally {
        await rival.end();
      }
    }

    it('maps a lost race on the source ID to 409 SOURCE_IN_USE', async () => {
      const response = await raceAgainst(
        // Tenant B's B1 takes S1 as its active source: a second active window of S1 is refused.
        `WITH asset AS (
           INSERT INTO inverter_assets (tenant_id, plant_id, asset_id, registered_at)
           VALUES ('tenant-b', 'P-B', 'B1', '2026-01-15T09:00:00Z') RETURNING tenant_id, id)
         INSERT INTO telemetry_source_assignments (tenant_id, asset_pk, telemetry_source_id, valid_from)
         SELECT tenant_id, id, 'S1', '2026-01-15T09:00:00Z' FROM asset`,
        { assetId: 'A1', telemetrySourceId: 'S1' },
      );
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ code: 'SOURCE_IN_USE' });
      // Rolled back as a whole: no asset A1 without an assignment.
      const { rows } = await server.pool.query(`SELECT 1 FROM inverter_assets WHERE asset_id = 'A1'`);
      expect(rows).toEqual([]);
    });

    it('maps a lost race on the asset ID to 409 ASSET_ID_TAKEN', async () => {
      const response = await raceAgainst(
        `INSERT INTO inverter_assets (tenant_id, plant_id, asset_id, registered_at)
         VALUES ('tenant-a', 'P-A', 'A1', '2026-01-15T10:00:00Z')`,
        { assetId: 'A1', telemetrySourceId: 'S1' },
      );
      expect(response.statusCode).toBe(409);
      expect(response.json()).toMatchObject({ code: 'ASSET_ID_TAKEN' });
      expect(await count('telemetry_source_assignments')).toBe(0);
    });

    it('leaves exactly one winner when the same source is registered concurrently', async () => {
      const responses = await Promise.all(
        ['A1', 'A2', 'A3', 'A4', 'A5'].map((asset) => register(TENANT_A, 'P-A', { assetId: asset, telemetrySourceId: 'S1' })),
      );
      const statuses = responses.map((response) => response.statusCode).sort();
      expect(statuses).toEqual([201, 409, 409, 409, 409]);
      for (const response of responses.filter((r) => r.statusCode === 409)) {
        expect(response.json()).toMatchObject({ code: 'SOURCE_IN_USE' });
      }
      expect(await count('inverter_assets')).toBe(1);
    });
  });
});

describe('GET /inverters/{assetId}', () => {
  it('returns the asset, its active source and every window, oldest first', async () => {
    await register(TENANT_A, 'P-A', { assetId: 'A1', telemetrySourceId: 'S1' });
    const response = await server.app.inject({ method: 'GET', url: '/inverters/A1', headers: TENANT_A });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      assetId: 'A1',
      plantId: 'P-A',
      telemetrySourceId: 'S1',
      registeredAt: '2026-01-15T10:00:00.123456Z',
      assignments: [{ telemetrySourceId: 'S1', validFrom: '2026-01-15T10:00:00.123456Z', validTo: null }],
    });
  });

  it('lists closed windows before the open one, with the open one as the active source', async () => {
    await register(TENANT_A, 'P-A', { assetId: 'A1', telemetrySourceId: 'S1' });
    // Flow D does not exist yet (M5); shape the windows directly.
    await server.pool.query(`UPDATE telemetry_source_assignments SET valid_to = '2026-01-15T10:21:00Z'`);
    await server.pool.query(
      `INSERT INTO telemetry_source_assignments (tenant_id, asset_pk, telemetry_source_id, valid_from)
       SELECT tenant_id, id, 'S4', '2026-01-15T10:21:00Z' FROM inverter_assets`,
    );
    const response = await server.app.inject({ method: 'GET', url: '/inverters/A1', headers: TENANT_A });
    expect(response.json()).toMatchObject({
      telemetrySourceId: 'S4',
      assignments: [
        { telemetrySourceId: 'S1', validFrom: '2026-01-15T10:00:00.123456Z', validTo: '2026-01-15T10:21:00Z' },
        { telemetrySourceId: 'S4', validFrom: '2026-01-15T10:21:00Z', validTo: null },
      ],
    });
  });

  it('answers 404 NOT_FOUND for another tenant\'s asset and for a missing one', async () => {
    await register(TENANT_A, 'P-A', { assetId: 'A1', telemetrySourceId: 'S1' });
    for (const [headers, asset] of [[TENANT_B, 'A1'], [TENANT_A, 'A9']] as const) {
      const response = await server.app.inject({ method: 'GET', url: `/inverters/${asset}`, headers });
      expect(response.statusCode).toBe(404);
      expect(response.json()).toEqual({ code: 'NOT_FOUND', message: 'Not found.' });
    }
  });

  it('refuses a malformed asset ID with 400 before the lookup', async () => {
    const response = await server.app.inject({ method: 'GET', url: '/inverters/A%201', headers: TENANT_A });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'INVALID_REQUEST' });
  });
});

describe('GET /inverters/{assetId}/latest (no reading yet)', () => {
  it('reports NO_READING with the active source and asOf for a new inverter', async () => {
    await register(TENANT_A, 'P-A', { assetId: 'A1', telemetrySourceId: 'S1' });
    await server.app.inject({ method: 'PUT', url: '/_test/clock', payload: { now: '2026-01-15T10:01:00Z' } });
    const response = await server.app.inject({ method: 'GET', url: '/inverters/A1/latest', headers: TENANT_A });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      assetId: 'A1',
      telemetrySourceId: 'S1',
      powerKw: null,
      measuredAt: null,
      status: 'NO_READING',
      asOf: '2026-01-15T10:01:00Z',
    });
  });

  it('answers 404 NOT_FOUND for another tenant\'s asset, 403 for the gateway, 401 without a token', async () => {
    await register(TENANT_A, 'P-A', { assetId: 'A1', telemetrySourceId: 'S1' });
    const cases = [
      [TENANT_B, 404, 'NOT_FOUND'],
      [GATEWAY, 403, 'FORBIDDEN'],
      [{}, 401, 'UNAUTHENTICATED'],
    ] as const;
    for (const [headers, status, code] of cases) {
      const response = await server.app.inject({ method: 'GET', url: '/inverters/A1/latest', headers });
      expect(response.statusCode).toBe(status);
      expect(response.json()).toMatchObject({ code });
    }
  });
});
