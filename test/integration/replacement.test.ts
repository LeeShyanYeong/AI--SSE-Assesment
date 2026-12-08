/**
 * Flow D (blueprint §6) against a real PostgreSQL: one transaction, the asset
 * row then the active assignment row locked FOR NO KEY UPDATE (§5.5), `T`
 * read after both locks, checks in the order of the diagram, the windows
 * closed and opened at `T`, nothing changed by a refusal or a failure, a
 * constraint violation on the new source mapped to 409 SOURCE_IN_USE
 * (contract 8), and a retired source assigned again (contract 9, ADR-003).
 */
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectionConfig } from '../../src/platform/db/index.js';
import { createLogger } from '../../src/platform/logging/index.js';
import { formatInstant, parseDatabaseInstant } from '../../src/platform/time/index.js';
import { createServer, type Server } from '../../src/server.js';
import { createDatabase, testConfig } from './support/db.js';

const TENANT_A = { authorization: 'Bearer tenant-a-token' };
const TENANT_B = { authorization: 'Bearer tenant-b-token' };
const GATEWAY = { authorization: 'Bearer telemetry-gateway-token' };

let server: Server;
let url: string;

beforeAll(async () => {
  url = await createDatabase('it_replacement');
  server = await createServer(testConfig(url, 'test'), createLogger('silent'), { migrationAttempts: 1 });
  await server.migrate();
});

afterAll(async () => {
  await server.close();
});

async function pin(now: string): Promise<void> {
  const response = await server.app.inject({ method: 'PUT', url: '/_test/clock', payload: { now } });
  expect(response.statusCode).toBe(200);
}

async function register(assetId: string, telemetrySourceId: string, headers = TENANT_A, plant = 'P-A') {
  const response = await server.app.inject({
    method: 'POST',
    url: `/plants/${plant}/inverters`,
    headers,
    payload: { assetId, telemetrySourceId },
  });
  expect(response.statusCode).toBe(201);
}

function replace(assetId: string, newTelemetrySourceId: string, headers: Record<string, string> = TENANT_A) {
  return server.app.inject({
    method: 'POST',
    url: `/inverters/${assetId}/replace`,
    headers,
    payload: { newTelemetrySourceId },
  });
}

function post(telemetrySourceId: string, eventId: string, measuredAt: string, powerWatts = 1_000) {
  return server.app.inject({
    method: 'POST',
    url: '/telemetry/readings',
    headers: GATEWAY,
    payload: { telemetrySourceId, eventId, measuredAt, powerWatts },
  });
}

/** A database instant as the API writes it: UTC, `Z`, microseconds. */
function iso(text: string | null): string | null {
  return text === null ? null : formatInstant(parseDatabaseInstant(text));
}

interface Window {
  asset: string;
  tenant: string;
  source: string;
  from: string | null;
  to: string | null;
}

/** Every assignment row, in insertion order. */
async function assignments(): Promise<Window[]> {
  const { rows } = await server.pool.query<{
    asset_id: string;
    tenant_id: string;
    telemetry_source_id: string;
    valid_from: string;
    valid_to: string | null;
  }>(
    `SELECT a.asset_id, s.tenant_id, s.telemetry_source_id, s.valid_from, s.valid_to
     FROM telemetry_source_assignments s JOIN inverter_assets a ON a.id = s.asset_pk
     ORDER BY s.id`,
  );
  return rows.map((row) => ({
    asset: row.asset_id,
    tenant: row.tenant_id,
    source: row.telemetry_source_id,
    from: iso(row.valid_from),
    to: iso(row.valid_to),
  }));
}

/** Every asset row, for "nothing changed" checks. */
async function assets(): Promise<unknown[]> {
  const { rows } = await server.pool.query<Record<string, unknown>>('SELECT * FROM inverter_assets ORDER BY id');
  return rows;
}

async function snapshot(): Promise<{ assets: unknown[]; assignments: Window[] }> {
  return { assets: await assets(), assignments: await assignments() };
}

/** Waits (bounded) until a statement matching `pattern` waits on a lock. Polled from the pool. */
async function waitUntilBlocked(pattern: string): Promise<void> {
  for (let attempt = 0; ; attempt += 1) {
    const { rows } = await server.pool.query<{ n: string }>(
      `SELECT count(*) AS n FROM pg_stat_activity
       WHERE wait_event_type = 'Lock' AND query LIKE $1 AND datname = current_database()`,
      [pattern],
    );
    if (Number(rows[0]?.n) > 0) {
      return;
    }
    if (attempt >= 500) {
      const activity = await server.pool.query(
        `SELECT state, wait_event_type, wait_event, query FROM pg_stat_activity WHERE datname = current_database()`,
      );
      throw new Error(`The statement never blocked: ${JSON.stringify(activity.rows)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function withRival<T>(work: (rival: pg.Client) => Promise<T>): Promise<T> {
  const rival = new pg.Client(connectionConfig(url));
  await rival.connect();
  try {
    return await work(rival);
  } finally {
    await rival.end();
  }
}

/** Fails instead of hanging when `promise` waits on a lock it should not wait on. */
function withinTenSeconds<T>(promise: Promise<T>, what: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error(what)), 10_000)),
  ]);
}

const S1_OPEN: Window = { asset: 'A1', tenant: 'tenant-a', source: 'S1', from: '2026-01-15T10:00:00Z', to: null };
const S2_OPEN: Window = { asset: 'A2', tenant: 'tenant-a', source: 'S2', from: '2026-01-15T10:00:00Z', to: null };

beforeEach(async () => {
  expect((await server.app.inject({ method: 'POST', url: '/_test/reset' })).statusCode).toBe(204);
  await pin('2026-01-15T10:00:00Z');
  await register('A1', 'S1');
  await register('A2', 'S2');
  await pin('2026-01-15T10:21:00Z');
});

describe('POST /inverters/{assetId}/replace: success (Flow D contracts 1, 2, 4)', () => {
  it('closes the old window at T, opens the new one at T, keeps the asset, and answers §8.2', async () => {
    const before = await assets();
    const response = await replace('A1', 'S4');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      assetId: 'A1',
      previousTelemetrySourceId: 'S1',
      telemetrySourceId: 'S4',
      replacedAt: '2026-01-15T10:21:00Z',
    });
    expect(await assignments()).toEqual([
      { ...S1_OPEN, to: '2026-01-15T10:21:00Z' },
      S2_OPEN,
      { asset: 'A1', tenant: 'tenant-a', source: 'S4', from: '2026-01-15T10:21:00Z', to: null },
    ]);
    expect(await assets()).toEqual(before);
  });

  it('keeps T to the microsecond', async () => {
    await pin('2026-01-15T10:21:00.123456Z');
    const response = await replace('A1', 'S4');
    expect(response.json()).toMatchObject({ replacedAt: '2026-01-15T10:21:00.123456Z' });
    const windows = await assignments();
    expect(windows[0]?.to).toBe('2026-01-15T10:21:00.123456Z');
    expect(windows[2]?.from).toBe('2026-01-15T10:21:00.123456Z');
  });

  it('shows both windows in the details; latest restarts on the new source; history keeps both', async () => {
    expect((await post('S1', 'e1', '2026-01-15T10:08:00Z', 40_000)).statusCode).toBe(201);
    expect((await replace('A1', 'S4')).statusCode).toBe(200);
    expect((await post('S4', 'e1', '2026-01-15T10:21:00Z', 2_000)).statusCode).toBe(201);
    const details = await server.app.inject({ method: 'GET', url: '/inverters/A1', headers: TENANT_A });
    expect(details.json()).toMatchObject({
      assetId: 'A1',
      telemetrySourceId: 'S4',
      assignments: [
        { telemetrySourceId: 'S1', validFrom: '2026-01-15T10:00:00Z', validTo: '2026-01-15T10:21:00Z' },
        { telemetrySourceId: 'S4', validFrom: '2026-01-15T10:21:00Z', validTo: null },
      ],
    });
    const latest = await server.app.inject({ method: 'GET', url: '/inverters/A1/latest', headers: TENANT_A });
    expect(latest.json()).toMatchObject({ telemetrySourceId: 'S4', powerKw: 2, status: 'FRESH' });
    const history = await server.app.inject({ method: 'GET', url: '/inverters/A1/history', headers: TENANT_A });
    const { readings } = history.json<{ readings: { telemetrySourceId: string }[] }>();
    expect(readings.map((r) => r.telemetrySourceId)).toEqual(['S1', 'S4']);
  });

  it('splits time at T to the microsecond: old source until T - 1 µs, new source from T', async () => {
    await pin('2026-01-15T10:21:00.5Z');
    expect((await replace('A1', 'S4')).statusCode).toBe(200);
    expect((await post('S1', 'a', '2026-01-15T10:21:00.499999Z')).statusCode).toBe(201);
    expect((await post('S1', 'b', '2026-01-15T10:21:00.5Z')).json()).toMatchObject({
      code: 'OUTSIDE_ASSIGNMENT_WINDOW',
    });
    expect((await post('S4', 'c', '2026-01-15T10:21:00.499999Z')).json()).toMatchObject({
      code: 'OUTSIDE_ASSIGNMENT_WINDOW',
    });
    expect((await post('S4', 'd', '2026-01-15T10:21:00.5Z')).statusCode).toBe(201);
  });

  it('allows a chain of replacements, each window closed where the next opens', async () => {
    expect((await replace('A1', 'S4')).statusCode).toBe(200);
    await pin('2026-01-15T10:21:00.000001Z');
    const second = await replace('A1', 'S5');
    expect(second.statusCode).toBe(200);
    expect(second.json()).toMatchObject({ previousTelemetrySourceId: 'S4', telemetrySourceId: 'S5' });
    expect((await assignments()).filter((w) => w.asset === 'A1')).toEqual([
      { ...S1_OPEN, to: '2026-01-15T10:21:00Z' },
      { ...S1_OPEN, source: 'S4', from: '2026-01-15T10:21:00Z', to: '2026-01-15T10:21:00.000001Z' },
      { ...S1_OPEN, source: 'S5', from: '2026-01-15T10:21:00.000001Z', to: null },
    ]);
  });
});

describe('POST /inverters/{assetId}/replace: a retired source may be assigned again (contract 9, ADR-003, E-28 to E-32)', () => {
  const S1_RETIRED: Window = { ...S1_OPEN, to: '2026-01-15T10:21:00Z' };
  const S4_ON_A1: Window = { ...S1_OPEN, source: 'S4', from: '2026-01-15T10:21:00Z', to: '2026-01-15T10:30:00Z' };

  async function history(assetId: string, headers = TENANT_A): Promise<{ source: string; event: string }[]> {
    const response = await server.app.inject({ method: 'GET', url: `/inverters/${assetId}/history`, headers });
    expect(response.statusCode).toBe(200);
    const { readings } = response.json<{ readings: { telemetrySourceId: string; eventId: string }[] }>();
    return readings.map((reading) => ({ source: reading.telemetrySourceId, event: reading.eventId }));
  }

  it('returns to the asset it came from as a new window; the earlier window is unchanged', async () => {
    expect((await replace('A1', 'S4')).statusCode).toBe(200);
    await pin('2026-01-15T10:30:00Z');
    const response = await replace('A1', 'S1');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      assetId: 'A1',
      previousTelemetrySourceId: 'S4',
      telemetrySourceId: 'S1',
      replacedAt: '2026-01-15T10:30:00Z',
    });
    expect((await assignments()).filter((w) => w.asset === 'A1')).toEqual([
      S1_RETIRED,
      S4_ON_A1,
      { ...S1_OPEN, from: '2026-01-15T10:30:00Z' },
    ]);
  });

  it('moves to another asset at the very instant it was retired: the windows touch', async () => {
    expect((await replace('A1', 'S4')).statusCode).toBe(200);
    const response = await replace('A2', 'S1');
    expect(response.statusCode).toBe(200);
    expect((await assignments()).filter((w) => w.source === 'S1')).toEqual([
      S1_RETIRED,
      { ...S2_OPEN, source: 'S1', from: '2026-01-15T10:21:00Z' },
    ]);
  });

  it('moves to an asset of another tenant, which sees none of its earlier readings', async () => {
    expect((await post('S1', 'early', '2026-01-15T10:08:00Z')).statusCode).toBe(201);
    await register('B1', 'S7', TENANT_B, 'P-B');
    expect((await replace('A1', 'S4')).statusCode).toBe(200);
    await pin('2026-01-15T10:30:00Z');
    expect((await replace('B1', 'S1', TENANT_B)).statusCode).toBe(200);
    expect((await post('S1', 'late', '2026-01-15T10:20:59.999999Z')).statusCode).toBe(201); // A1's window
    expect((await post('S1', 'new', '2026-01-15T10:30:00Z')).statusCode).toBe(201); // B1's window
    expect(await history('A1')).toEqual([
      { source: 'S1', event: 'early' },
      { source: 'S1', event: 'late' },
    ]);
    expect(await history('B1', TENANT_B)).toEqual([{ source: 'S1', event: 'new' }]);
  });

  it('resolves each reading to the window that holds measured_at; between two windows it is rejected (E-29, E-30)', async () => {
    expect((await replace('A1', 'S4')).statusCode).toBe(200);
    await pin('2026-01-15T10:30:00Z');
    expect((await replace('A1', 'S1')).statusCode).toBe(200);
    const sent: [string, string, number, string | undefined][] = [
      ['first-last', '2026-01-15T10:20:59.999999Z', 201, undefined],
      ['gap-first', '2026-01-15T10:21:00Z', 422, 'OUTSIDE_ASSIGNMENT_WINDOW'],
      ['gap-last', '2026-01-15T10:29:59.999999Z', 422, 'OUTSIDE_ASSIGNMENT_WINDOW'],
      ['second-first', '2026-01-15T10:30:00Z', 201, undefined],
      ['before-first', '2026-01-15T09:59:59.999999Z', 422, 'OUTSIDE_ASSIGNMENT_WINDOW'],
    ];
    for (const [event, measuredAt, status, code] of sent) {
      const response = await post('S1', event, measuredAt);
      expect([event, response.statusCode, response.json<{ code?: string }>().code]).toEqual([event, status, code]);
    }
    // Each stored reading points at the window that holds it.
    const { rows } = await server.pool.query<{ event_id: string; valid_from: string }>(
      `SELECT r.event_id, s.valid_from FROM telemetry_readings r
       JOIN telemetry_source_assignments s ON s.id = r.assignment_id ORDER BY r.measured_at`,
    );
    expect(rows.map((row) => [row.event_id, iso(row.valid_from)])).toEqual([
      ['first-last', '2026-01-15T10:00:00Z'],
      ['second-first', '2026-01-15T10:30:00Z'],
    ]);
  });

  it('latest counts only readings of the new window: an earlier reading of the same source is history (E-31)', async () => {
    expect((await post('S1', 'early', '2026-01-15T10:20:00Z', 40_000)).statusCode).toBe(201);
    expect((await replace('A1', 'S4')).statusCode).toBe(200);
    await pin('2026-01-15T10:22:00Z');
    expect((await replace('A1', 'S1')).statusCode).toBe(200);
    const latest = () => server.app.inject({ method: 'GET', url: '/inverters/A1/latest', headers: TENANT_A });
    // 10:20 is two minutes old and from S1, the active source, but it belongs to the earlier window.
    expect((await latest()).json()).toEqual({
      assetId: 'A1',
      telemetrySourceId: 'S1',
      powerKw: null,
      measuredAt: null,
      status: 'NO_READING',
      asOf: '2026-01-15T10:22:00Z',
    });
    expect((await post('S1', 'new', '2026-01-15T10:22:00Z', 41_000)).statusCode).toBe(201);
    expect((await latest()).json()).toMatchObject({ status: 'FRESH', powerKw: 41, measuredAt: '2026-01-15T10:22:00Z' });
  });

  it('keeps one idempotency key for the whole life of the source: an event ID of the earlier window is a duplicate (E-32)', async () => {
    expect((await post('S1', 'e1', '2026-01-15T10:08:00Z', 40_000)).statusCode).toBe(201);
    expect((await replace('A1', 'S4')).statusCode).toBe(200);
    await pin('2026-01-15T10:30:00Z');
    expect((await replace('A1', 'S1')).statusCode).toBe(200);
    const again = await post('S1', 'e1', '2026-01-15T10:30:00Z', 41_000);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual({ result: 'DUPLICATE', telemetrySourceId: 'S1', eventId: 'e1' });
    expect(await history('A1')).toEqual([{ source: 'S1', event: 'e1' }]);
  });

  it('a replacement of the returned source checks only the readings of its active window', async () => {
    expect((await replace('A1', 'S4')).statusCode).toBe(200);
    await pin('2026-01-15T10:30:00Z');
    expect((await replace('A1', 'S1')).statusCode).toBe(200);
    expect((await post('S1', 'late', '2026-01-15T10:20:00Z')).statusCode).toBe(201); // the earlier window
    await pin('2026-01-15T10:31:00Z');
    expect((await replace('A1', 'S5')).statusCode).toBe(200);
    expect((await assignments()).filter((w) => w.source === 'S1')).toEqual([
      S1_RETIRED,
      { ...S1_OPEN, from: '2026-01-15T10:30:00Z', to: '2026-01-15T10:31:00Z' },
    ]);
  });

  it('lets exactly one of two assets claim the same retired source at once', async () => {
    await register('A3', 'S3');
    expect((await replace('A1', 'S4')).statusCode).toBe(200);
    await pin('2026-01-15T10:30:00Z');
    const responses = await Promise.all([replace('A2', 'S1'), replace('A3', 'S1')]);
    expect(responses.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(responses.find((r) => r.statusCode === 409)?.json()).toMatchObject({ code: 'SOURCE_IN_USE' });
    const windows = await assignments();
    expect(windows.filter((w) => w.source === 'S1' && w.to === null)).toHaveLength(1);
    expect(windows.filter((w) => w.to === null)).toHaveLength(3);
  });
});

describe('POST /inverters/{assetId}/replace: refusals change nothing (contracts 3, 5, 7; E-19, E-24, E-25, E-33)', () => {
  it.each([
    ['the active source of another asset', 'S2'],
    ['the asset\'s own active source', 'S1'],
  ])('refuses %s with 409 SOURCE_IN_USE', async (_name, source) => {
    const before = await snapshot();
    const response = await replace('A1', source);
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ code: 'SOURCE_IN_USE', message: expect.any(String) as string });
    expect(await snapshot()).toEqual(before);
  });

  it('refuses a retired source whose last window ends after T (the clock moved backwards) with 409 SOURCE_IN_USE (E-33)', async () => {
    expect((await replace('A1', 'S4')).statusCode).toBe(200); // S1 is retired at 10:21
    await pin('2026-01-15T10:20:59.999999Z');
    const before = await snapshot();
    // T is after the start of A2's window (10:00), so only S1's earlier window stands in the way.
    const response = await replace('A2', 'S1');
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ code: 'SOURCE_IN_USE', message: expect.any(String) as string });
    expect(await snapshot()).toEqual(before);
  });

  it('refuses a source used by another tenant with 409 SOURCE_IN_USE (source IDs are global, A-8)', async () => {
    await register('B1', 'S7', TENANT_B, 'P-B');
    const before = await snapshot();
    const response = await replace('A1', 'S7');
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: 'SOURCE_IN_USE' });
    expect(await snapshot()).toEqual(before);
  });

  it('refuses T equal to the start of the active window with 409 REPLACEMENT_CONFLICT; 1 µs later succeeds', async () => {
    await pin('2026-01-15T10:00:00Z');
    const before = await snapshot();
    const response = await replace('A1', 'S4');
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ code: 'REPLACEMENT_CONFLICT', message: expect.any(String) as string });
    expect(await snapshot()).toEqual(before);
    await pin('2026-01-15T10:00:00.000001Z');
    expect((await replace('A1', 'S4')).statusCode).toBe(200);
  });

  it('refuses when the old source holds a reading measured exactly at T; succeeds 1 µs after it', async () => {
    await pin('2026-01-15T10:20:45Z');
    expect((await post('S1', 'ahead', '2026-01-15T10:21:00Z')).statusCode).toBe(201);
    await pin('2026-01-15T10:21:00Z');
    const before = await snapshot();
    const response = await replace('A1', 'S4');
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: 'REPLACEMENT_CONFLICT' });
    expect(await snapshot()).toEqual(before);
    await pin('2026-01-15T10:21:00.000001Z');
    expect((await replace('A1', 'S4')).statusCode).toBe(200);
  });

  it('refuses when the old source holds a reading measured after T', async () => {
    await pin('2026-01-15T10:20:45Z');
    expect((await post('S1', 'ahead', '2026-01-15T10:21:10Z')).statusCode).toBe(201);
    await pin('2026-01-15T10:21:00Z');
    expect((await replace('A1', 'S4')).json()).toMatchObject({ code: 'REPLACEMENT_CONFLICT' });
  });

  it('ignores readings of other assignments when it checks the old source', async () => {
    await pin('2026-01-15T10:20:45Z');
    expect((await post('S2', 'ahead', '2026-01-15T10:21:10Z')).statusCode).toBe(201);
    await pin('2026-01-15T10:21:00Z');
    expect((await replace('A1', 'S4')).statusCode).toBe(200);
  });

  it('checks the source before T: a used source is SOURCE_IN_USE even when T also conflicts (contract 7)', async () => {
    await pin('2026-01-15T10:00:00Z');
    expect((await replace('A1', 'S2')).json()).toMatchObject({ code: 'SOURCE_IN_USE' });
  });

  it('checks the asset first: another tenant\'s or an unknown asset is 404 even with a used source', async () => {
    const before = await snapshot();
    const crossTenant = await replace('A1', 'S2', TENANT_B);
    expect(crossTenant.statusCode).toBe(404);
    expect(crossTenant.json()).toMatchObject({ code: 'NOT_FOUND' });
    expect((await replace('NOPE', 'S2')).json()).toMatchObject({ code: 'NOT_FOUND' });
    expect(await snapshot()).toEqual(before);
  });
});

describe('POST /inverters/{assetId}/replace: failure rolls back (contract 5, E-13)', () => {
  it('rolls back the closed window when the transaction fails after closing it; the fault is one-shot', async () => {
    const before = await snapshot();
    const armed = await server.app.inject({
      method: 'POST',
      url: '/_test/faults',
      payload: { point: 'replacement.after-close-old' },
    });
    expect(armed.statusCode).toBe(204);
    const failed = await replace('A1', 'S4');
    expect(failed.statusCode).toBe(500);
    expect(failed.json()).toMatchObject({ code: 'INTERNAL' });
    expect(await snapshot()).toEqual(before);
    expect((await post('S1', 'e2', '2026-01-15T10:21:00Z')).statusCode).toBe(201);
    expect((await post('S4', 'e3', '2026-01-15T10:21:00Z')).json()).toMatchObject({ code: 'UNKNOWN_SOURCE' });
    await pin('2026-01-15T10:22:00Z');
    expect((await replace('A1', 'S4')).statusCode).toBe(200);
  });
});

describe('POST /inverters/{assetId}/replace: a race on the new source is 409 SOURCE_IN_USE (contract 8)', () => {
  const rivalClaimsS9 = async (rival: pg.Client): Promise<void> => {
    await rival.query('BEGIN');
    const { rows } = await rival.query<{ id: string }>(
      `INSERT INTO inverter_assets (tenant_id, plant_id, asset_id, registered_at)
       VALUES ('tenant-a', 'P-A', 'A3', '2026-01-15T10:20:00Z') RETURNING id`,
    );
    await rival.query(
      `INSERT INTO telemetry_source_assignments (tenant_id, asset_pk, telemetry_source_id, valid_from)
       VALUES ('tenant-a', $1, 'S9', '2026-01-15T10:20:00Z')`,
      [rows[0]?.id],
    );
  };

  it('passes the pre-check, loses the unique constraint to a committed rival, rolls back and answers 409', async () => {
    const response = await withRival(async (rival) => {
      await rivalClaimsS9(rival);
      const pending = replace('A1', 'S9');
      await waitUntilBlocked('%INSERT INTO telemetry_source_assignments%');
      await rival.query('COMMIT');
      return pending;
    });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toEqual({ code: 'SOURCE_IN_USE', message: expect.any(String) as string });
    const windows = await assignments();
    expect(windows.filter((w) => w.asset === 'A1')).toEqual([S1_OPEN]);
    expect(windows.filter((w) => w.source === 'S9')).toEqual([
      { asset: 'A3', tenant: 'tenant-a', source: 'S9', from: '2026-01-15T10:20:00Z', to: null },
    ]);
  });

  it('succeeds when the rival rolls back', async () => {
    const response = await withRival(async (rival) => {
      await rivalClaimsS9(rival);
      const pending = replace('A1', 'S9');
      await waitUntilBlocked('%INSERT INTO telemetry_source_assignments%');
      await rival.query('ROLLBACK');
      return pending;
    });
    expect(response.statusCode).toBe(200);
    expect((await assignments()).filter((w) => w.asset === 'A1').map((w) => w.source)).toEqual(['S1', 'S9']);
  });

  it('lets exactly one of two assets claim the same new source at once', async () => {
    const responses = await Promise.all([replace('A1', 'S9'), replace('A2', 'S9')]);
    expect(responses.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const loser = responses.find((r) => r.statusCode === 409);
    expect(loser?.json()).toMatchObject({ code: 'SOURCE_IN_USE' });
    const windows = await assignments();
    expect(windows.filter((w) => w.source === 'S9')).toHaveLength(1);
    expect(windows.filter((w) => w.to === null)).toHaveLength(2);
  });
});

describe('POST /inverters/{assetId}/replace: concurrent replacements of one asset (contract 6, E-12)', () => {
  it('at one instant, exactly one succeeds and every other gets 409; one active assignment remains', async () => {
    const responses = await Promise.all(['S4', 'S5', 'S6', 'S7', 'S8'].map((source) => replace('A1', source)));
    const statuses = responses.map((r) => r.statusCode);
    expect(statuses.filter((s) => s === 200)).toHaveLength(1);
    expect(statuses.filter((s) => s === 409)).toHaveLength(4);
    for (const response of responses.filter((r) => r.statusCode === 409)) {
      expect(response.json()).toMatchObject({ code: 'REPLACEMENT_CONFLICT' });
    }
    const a1 = (await assignments()).filter((w) => w.asset === 'A1');
    expect(a1).toHaveLength(2);
    expect(a1.filter((w) => w.to === null)).toHaveLength(1);
  });

  it('with the same new source, one succeeds and the other is SOURCE_IN_USE', async () => {
    const responses = await Promise.all([replace('A1', 'S4'), replace('A1', 'S4')]);
    expect(responses.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    expect(responses.find((r) => r.statusCode === 409)?.json()).toMatchObject({ code: 'SOURCE_IN_USE' });
  });
});

describe('POST /inverters/{assetId}/replace: lock order and modes (§5.5, ADR-010, contract 2)', () => {
  it('waits for ingestion holding the assignment FOR SHARE, and reads T only after it got the lock', async () => {
    const response = await withRival(async (rival) => {
      await rival.query('BEGIN');
      await rival.query(`SELECT id FROM telemetry_source_assignments WHERE telemetry_source_id = 'S1' FOR SHARE`);
      const pending = replace('A1', 'S4');
      await waitUntilBlocked('%telemetry_source_assignments%FOR NO KEY UPDATE%');
      await pin('2026-01-15T10:22:00Z');
      await rival.query('COMMIT');
      return pending;
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ replacedAt: '2026-01-15T10:22:00Z' });
  });

  it('validates against a reading the waited-for ingestion committed (no reading left outside its window)', async () => {
    const response = await withRival(async (rival) => {
      await rival.query('BEGIN');
      const { rows } = await rival.query<{ id: string; asset_pk: string }>(
        `SELECT id, asset_pk FROM telemetry_source_assignments WHERE telemetry_source_id = 'S1' FOR SHARE`,
      );
      await rival.query(
        `INSERT INTO telemetry_readings (tenant_id, asset_pk, assignment_id, telemetry_source_id, event_id,
                                         measured_at, received_at, power_watts)
         VALUES ('tenant-a', $1, $2, 'S1', 'late', '2026-01-15T10:21:10Z', '2026-01-15T10:20:59Z', 1000)`,
        [rows[0]?.asset_pk, rows[0]?.id],
      );
      const pending = replace('A1', 'S4');
      await waitUntilBlocked('%telemetry_source_assignments%FOR NO KEY UPDATE%');
      await rival.query('COMMIT');
      return pending;
    });
    expect(response.statusCode).toBe(409);
    expect(response.json()).toMatchObject({ code: 'REPLACEMENT_CONFLICT' });
    expect((await assignments()).filter((w) => w.asset === 'A1')).toEqual([S1_OPEN]);
  });

  it('does not wait on FOR KEY SHARE (reading foreign keys) on the asset or the assignment row: not FOR UPDATE', async () => {
    await withRival(async (rival) => {
      await rival.query('BEGIN');
      await rival.query(`SELECT id FROM inverter_assets WHERE asset_id = 'A1' FOR KEY SHARE`);
      await rival.query(`SELECT id FROM telemetry_source_assignments WHERE telemetry_source_id = 'S1' FOR KEY SHARE`);
      const response = await withinTenSeconds(replace('A1', 'S4'), 'The replacement waited on FOR KEY SHARE.');
      expect(response.statusCode).toBe(200);
      await rival.query('COMMIT');
    });
  });

  it('locks the asset row first: a replacement queued on the asset has not locked the assignment yet', async () => {
    const response = await withRival(async (rival) => {
      await rival.query('BEGIN');
      await rival.query(`SELECT id FROM inverter_assets WHERE asset_id = 'A1' FOR NO KEY UPDATE`);
      const pending = replace('A1', 'S4');
      await waitUntilBlocked('%inverter_assets%FOR NO KEY UPDATE%');
      const share = await server.pool.query(
        `SELECT id FROM telemetry_source_assignments WHERE telemetry_source_id = 'S1' FOR SHARE NOWAIT`,
      );
      expect(share.rows).toHaveLength(1);
      await rival.query('COMMIT');
      return pending;
    });
    expect(response.statusCode).toBe(200);
  });
});
