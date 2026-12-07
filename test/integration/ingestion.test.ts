/**
 * Flow B (blueprint §6) and the history and latest views of Flow C against a
 * real PostgreSQL: checks in the order of the diagram, duplicates decided by
 * the unique key (ON CONFLICT DO NOTHING), the assignment row locked FOR SHARE
 * (§5.5), rejected readings logged at WARN, history oldest first, latest from
 * the active assignment with the tie-break of E-21.
 */
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectionConfig } from '../../src/platform/db/index.js';
import { createLogger } from '../../src/platform/logging/index.js';
import { createServer, type Server } from '../../src/server.js';
import { createDatabase, testConfig } from './support/db.js';

const TENANT_A = { authorization: 'Bearer tenant-a-token' };
const TENANT_B = { authorization: 'Bearer tenant-b-token' };
const GATEWAY = { authorization: 'Bearer telemetry-gateway-token' };

/** WARN and above, as JSON objects, for the log assertions of Flow B contract 9. */
const logLines: Record<string, unknown>[] = [];
const logger = createLogger('warn', {
  write(line: string) {
    logLines.push(JSON.parse(line) as Record<string, unknown>);
  },
});

let server: Server;
let url: string;

beforeAll(async () => {
  url = await createDatabase('it_ingestion');
  server = await createServer(testConfig(url, 'test'), logger, { migrationAttempts: 1 });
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

function post(body: unknown, headers: Record<string, string> = GATEWAY) {
  return server.app.inject({ method: 'POST', url: '/telemetry/readings', headers, payload: body as object });
}

function reading(eventId: string, measuredAt: string, powerWatts: unknown = 40_000, telemetrySourceId = 'S1') {
  return { telemetrySourceId, eventId, measuredAt, powerWatts };
}

function view(asset: string, which: 'history' | 'latest', headers: Record<string, string> = TENANT_A) {
  return server.app.inject({ method: 'GET', url: `/inverters/${asset}/${which}`, headers });
}

interface StoredRow {
  telemetry_source_id: string;
  event_id: string;
  measured_at: string;
  received_at: string;
  power_watts: string;
}

async function storedReadings(): Promise<StoredRow[]> {
  const { rows } = await server.pool.query<StoredRow>(
    `SELECT telemetry_source_id, event_id, measured_at, received_at, power_watts
     FROM telemetry_readings ORDER BY id`,
  );
  return rows;
}

/** Closes the active window of `oldSource` at `t` and opens `newSource` at `t`, as a replacement would. */
async function switchSource(oldSource: string, newSource: string, t: string): Promise<void> {
  await server.pool.query(
    `WITH closed AS (
       UPDATE telemetry_source_assignments SET valid_to = $3
       WHERE telemetry_source_id = $1 RETURNING tenant_id, asset_pk)
     INSERT INTO telemetry_source_assignments (tenant_id, asset_pk, telemetry_source_id, valid_from)
     SELECT tenant_id, asset_pk, $2, $3 FROM closed`,
    [oldSource, newSource, t],
  );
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

beforeEach(async () => {
  expect((await server.app.inject({ method: 'POST', url: '/_test/reset' })).statusCode).toBe(204);
  await pin('2026-01-15T10:00:00Z');
  await register('A1', 'S1');
  await register('A2', 'S2');
  await pin('2026-01-15T10:09:00Z');
  logLines.length = 0;
});

describe('POST /telemetry/readings: accepted', () => {
  it('answers 201 ACCEPTED and stores the reading against the source\'s assignment, received_at = now', async () => {
    const response = await post(reading('e1', '2026-01-15T10:08:00Z'));
    expect(response.statusCode).toBe(201);
    expect(response.json()).toEqual({ result: 'ACCEPTED', telemetrySourceId: 'S1', eventId: 'e1' });
    expect(response.headers['x-request-id']).toBeTruthy();
    const { rows } = await server.pool.query(
      `SELECT r.tenant_id, x.asset_id, a.telemetry_source_id AS assigned, r.telemetry_source_id, r.event_id,
              r.measured_at, r.received_at, r.power_watts
       FROM telemetry_readings r
       JOIN inverter_assets x ON x.id = r.asset_pk
       JOIN telemetry_source_assignments a ON a.id = r.assignment_id`,
    );
    expect(rows).toEqual([
      {
        tenant_id: 'tenant-a',
        asset_id: 'A1',
        assigned: 'S1',
        telemetry_source_id: 'S1',
        event_id: 'e1',
        measured_at: '2026-01-15 10:08:00+00',
        received_at: '2026-01-15 10:09:00+00',
        power_watts: '40000',
      },
    ]);
  });

  it('stores an offset timestamp as the same instant and truncates below a microsecond (K-4.8)', async () => {
    expect((await post(reading('e1', '2026-01-15T18:08:00.1234567+08:00'))).statusCode).toBe(201);
    expect((await post(reading('e2', '2026-01-15T05:07:59.9999999-05:00'))).statusCode).toBe(201);
    const rows = await storedReadings();
    expect(rows.map((row) => row.measured_at)).toEqual([
      '2026-01-15 10:08:00.123456+00',
      '2026-01-15 10:07:59.999999+00',
    ]);
    const history = (await view('A1', 'history')).json<{ readings: { measuredAt: string }[] }>();
    expect(history.readings.map((r) => r.measuredAt)).toEqual([
      '2026-01-15T10:07:59.999999Z',
      '2026-01-15T10:08:00.123456Z',
    ]);
  });

  it('accepts zero watts and the largest power, 10^12 W', async () => {
    expect((await post(reading('e1', '2026-01-15T10:08:00Z', 0))).statusCode).toBe(201);
    expect((await post(reading('e2', '2026-01-15T10:08:01Z', 1_000_000_000_000))).statusCode).toBe(201);
    expect((await storedReadings()).map((row) => row.power_watts)).toEqual(['0', '1000000000000']);
  });

  it('accepts the same event ID from two sources (E-3)', async () => {
    expect((await post(reading('e1', '2026-01-15T10:08:00Z', 40_000, 'S1'))).statusCode).toBe(201);
    expect((await post(reading('e1', '2026-01-15T10:08:00Z', 10_000, 'S2'))).statusCode).toBe(201);
    expect(await storedReadings()).toHaveLength(2);
  });
});

describe('POST /telemetry/readings: duplicates (Flow B contracts 3 and 4)', () => {
  it('answers 200 DUPLICATE and keeps the first stored row unchanged, even with another payload', async () => {
    expect((await post(reading('e1', '2026-01-15T10:08:00Z', 40_000))).statusCode).toBe(201);
    const before = await storedReadings();
    await pin('2026-01-15T10:10:00Z');
    const same = await post(reading('e1', '2026-01-15T10:08:00Z', 40_000));
    const different = await post(reading('e1', '2026-01-15T10:07:00Z', 99_000));
    for (const response of [same, different]) {
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ result: 'DUPLICATE', telemetrySourceId: 'S1', eventId: 'e1' });
    }
    expect(await storedReadings()).toEqual(before);
  });

  it('logs a duplicate whose payload differs at WARN, and an identical one not at all (K-4.2)', async () => {
    await post(reading('e1', '2026-01-15T10:08:00Z', 40_000));
    await post(reading('e1', '2026-01-15T10:08:00Z', 40_000));
    expect(logLines).toEqual([]);
    await post(reading('e1', '2026-01-15T10:08:00Z', 99_000));
    expect(logLines).toHaveLength(1);
    expect(logLines[0]).toMatchObject({
      level: 'warn',
      telemetrySourceId: 'S1',
      eventId: 'e1',
      powerWatts: 99_000,
      differences: ['powerWatts'],
    });
  });

  it('stores one row when the same reading is sent 10 times at once: 1 x 201, 9 x 200 (E-18)', async () => {
    const responses = await Promise.all(
      Array.from({ length: 10 }, () => post(reading('e1', '2026-01-15T10:08:00Z'))),
    );
    const statuses = responses.map((response) => response.statusCode).sort();
    expect(statuses).toEqual([200, 200, 200, 200, 200, 200, 200, 200, 200, 201]);
    expect(await storedReadings()).toHaveLength(1);
  });

  it('waits for an uncommitted copy of the same event: DUPLICATE if it commits, ACCEPTED if it rolls back', async () => {
    const rivalInsert = `INSERT INTO telemetry_readings (tenant_id, asset_pk, assignment_id, telemetry_source_id,
                                                         event_id, measured_at, received_at, power_watts)
                         SELECT tenant_id, asset_pk, id, telemetry_source_id, $1, '2026-01-15T10:08:00Z', '2026-01-15T10:08:30Z', 1
                         FROM telemetry_source_assignments WHERE telemetry_source_id = 'S1'`;
    const committed = await withRival(async (rival) => {
      await rival.query('BEGIN');
      await rival.query(rivalInsert, ['e1']);
      const pending = post(reading('e1', '2026-01-15T10:08:00Z'));
      await waitUntilBlocked('%INSERT INTO telemetry_readings%');
      await rival.query('COMMIT');
      return pending;
    });
    expect(committed.statusCode).toBe(200);
    expect(committed.json()).toMatchObject({ result: 'DUPLICATE' });

    const rolledBack = await withRival(async (rival) => {
      await rival.query('BEGIN');
      await rival.query(rivalInsert, ['e2']);
      const pending = post(reading('e2', '2026-01-15T10:08:00Z'));
      await waitUntilBlocked('%INSERT INTO telemetry_readings%');
      await rival.query('ROLLBACK');
      return pending;
    });
    expect(rolledBack.statusCode).toBe(201);
    expect((await storedReadings()).map((row) => [row.event_id, row.power_watts])).toEqual([
      ['e1', '1'],
      ['e2', '40000'],
    ]);
  });
});

describe('POST /telemetry/readings: rejected (422), in the order of the diagram', () => {
  async function expectRejected(body: unknown, code: string): Promise<void> {
    const response = await post(body);
    expect(response.statusCode).toBe(422);
    expect(response.json()).toEqual({ code, message: expect.any(String) as string });
  }

  it('refuses an unknown source with UNKNOWN_SOURCE (E-15)', async () => {
    await expectRejected(reading('e9', '2026-01-15T10:08:00Z', 1000, 'S9'), 'UNKNOWN_SOURCE');
  });

  it('refuses a reading measured before registration; the registration instant itself is inside (E-14)', async () => {
    await expectRejected(reading('e8', '2026-01-15T09:59:59.999999Z'), 'OUTSIDE_ASSIGNMENT_WINDOW');
    expect((await post(reading('e9', '2026-01-15T10:00:00Z'))).statusCode).toBe(201);
  });

  it('allows exactly 30 s of device clock lead and refuses one microsecond more (E-16)', async () => {
    expect((await post(reading('e1', '2026-01-15T10:09:30Z'))).statusCode).toBe(201);
    await expectRejected(reading('e2', '2026-01-15T10:09:30.000001Z'), 'FUTURE_MEASUREMENT');
  });

  it('decides the window by measured_at, half-open: [valid_from, valid_to) (E-8 to E-11)', async () => {
    await switchSource('S1', 'S4', '2026-01-15T10:05:00Z');
    expect((await post(reading('old-before', '2026-01-15T10:04:59.999999Z', 1, 'S1'))).statusCode).toBe(201);
    await expectRejected(reading('old-at', '2026-01-15T10:05:00Z', 1, 'S1'), 'OUTSIDE_ASSIGNMENT_WINDOW');
    await expectRejected(reading('new-before', '2026-01-15T10:04:59.999999Z', 1, 'S4'), 'OUTSIDE_ASSIGNMENT_WINDOW');
    expect((await post(reading('new-at', '2026-01-15T10:05:00Z', 1, 'S4'))).statusCode).toBe(201);
  });

  it('reports the first broken rule: unknown source before future, outside window before future', async () => {
    await expectRejected(reading('e1', '2026-01-15T11:00:00Z', 1, 'S9'), 'UNKNOWN_SOURCE');
    await switchSource('S1', 'S4', '2026-01-15T10:05:00Z');
    await expectRejected(reading('e2', '2026-01-15T11:00:00Z', 1, 'S1'), 'OUTSIDE_ASSIGNMENT_WINDOW');
  });

  it('stores nothing and logs each rejection at WARN with source, event, measuredAt and code (contract 9)', async () => {
    await post(reading('e1', '2026-01-15T10:08:00Z', 1, 'S9'));
    await post(reading('e2', '2026-01-15T09:00:00+00:00'));
    await post(reading('e3', '2026-01-15T10:10:00Z'));
    await post(reading('e4', '2026-01-15T10:08:00Z', -1));
    expect(await storedReadings()).toEqual([]);
    expect(logLines.map(({ level, telemetrySourceId, eventId, measuredAt, code }) => ({
      level, telemetrySourceId, eventId, measuredAt, code,
    }))).toEqual([
      { level: 'warn', telemetrySourceId: 'S9', eventId: 'e1', measuredAt: '2026-01-15T10:08:00Z', code: 'UNKNOWN_SOURCE' },
      { level: 'warn', telemetrySourceId: 'S1', eventId: 'e2', measuredAt: '2026-01-15T09:00:00Z', code: 'OUTSIDE_ASSIGNMENT_WINDOW' },
      { level: 'warn', telemetrySourceId: 'S1', eventId: 'e3', measuredAt: '2026-01-15T10:10:00Z', code: 'FUTURE_MEASUREMENT' },
      { level: 'warn', telemetrySourceId: 'S1', eventId: 'e4', measuredAt: '2026-01-15T10:08:00Z', code: 'INVALID_REQUEST' },
    ]);
  });

  it('logs a body the framework refuses, and the 401 and 403 of the gate, at WARN with the code (contract 9)', async () => {
    const malformed = await server.app.inject({
      method: 'POST',
      url: '/telemetry/readings',
      headers: { ...GATEWAY, 'content-type': 'application/json' },
      payload: '{not json',
    });
    expect(malformed.statusCode).toBe(400);
    const anonymous = await post(reading('e5', '2026-01-15T10:08:00Z'), {});
    expect(anonymous.statusCode).toBe(401);
    const operator = await post(reading('e6', '2026-01-15T10:08:00Z'), TENANT_A);
    expect(operator.statusCode).toBe(403);
    expect(await storedReadings()).toEqual([]);
    expect(logLines.map(({ level, message, code }) => ({ level, message, code }))).toEqual([
      { level: 'warn', message: 'reading rejected', code: 'INVALID_REQUEST' },
      { level: 'warn', message: 'reading rejected', code: 'UNAUTHENTICATED' },
      { level: 'warn', message: 'reading rejected', code: 'FORBIDDEN' },
    ]);
  });
});

describe('POST /telemetry/readings: authentication, then validation, then lookup (§8.5 contract 5)', () => {
  it('answers 401 without a token and 403 for an operator, before looking at the body', async () => {
    const bad = { powerWatts: -1 };
    const anonymous = await post(bad, {});
    expect(anonymous.statusCode).toBe(401);
    expect(anonymous.json()).toMatchObject({ code: 'UNAUTHENTICATED' });
    for (const operator of [TENANT_A, TENANT_B]) {
      const response = await post(reading('e1', '2026-01-15T10:08:00Z'), operator);
      expect(response.statusCode).toBe(403);
      expect(response.json()).toMatchObject({ code: 'FORBIDDEN' });
      expect((await post(bad, operator)).statusCode).toBe(403);
    }
    expect(await storedReadings()).toEqual([]);
  });

  it.each([
    ['negative power', reading('e1', '2026-01-15T10:08:00Z', -1)],
    ['fractional power', reading('e1', '2026-01-15T10:08:00Z', 1.5)],
    ['power as a string', reading('e1', '2026-01-15T10:08:00Z', '40000')],
    ['power above 10^12 W', reading('e1', '2026-01-15T10:08:00Z', 1_000_000_000_001)],
    ['a timestamp without an offset', reading('e1', '2026-01-15T10:08:00')],
    ['a timestamp that is not a date', reading('e1', '2026-02-30T10:08:00Z')],
    ['a missing eventId', { telemetrySourceId: 'S1', measuredAt: '2026-01-15T10:08:00Z', powerWatts: 1 }],
    ['a malformed source ID', reading('e1', '2026-01-15T10:08:00Z', 1, 'S 1')],
    ['an event ID of 65 characters', reading('e'.repeat(65), '2026-01-15T10:08:00Z')],
    ['a body that is not an object', [reading('e1', '2026-01-15T10:08:00Z')]],
  ])('refuses %s with 400 INVALID_REQUEST and stores nothing', async (_name, body) => {
    const response = await post(body);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await storedReadings()).toEqual([]);
  });

  it('validates before the lookup: an unknown source with a bad payload is 400, not 422', async () => {
    const response = await post(reading('e1', '2026-01-15T10:08:00Z', -1, 'S9'));
    expect(response.statusCode).toBe(400);
  });
});

describe('POST /telemetry/readings: the assignment row is locked FOR SHARE (§5.5, ADR-010)', () => {
  it('runs alongside another FOR SHARE holder (concurrent ingestion) without waiting', async () => {
    await withRival(async (rival) => {
      await rival.query('BEGIN');
      await rival.query(`SELECT id FROM telemetry_source_assignments WHERE telemetry_source_id = 'S1' FOR SHARE`);
      const response = await Promise.race([
        post(reading('e1', '2026-01-15T10:08:00Z')),
        new Promise<never>((_resolve, reject) =>
          setTimeout(() => reject(new Error('Ingestion waited on a FOR SHARE lock.')), 10_000),
        ),
      ]);
      expect(response.statusCode).toBe(201);
      await rival.query('COMMIT');
    });
  });

  it('waits for a replacement holding FOR NO KEY UPDATE, then validates against the committed window', async () => {
    const response = await withRival(async (rival) => {
      await rival.query('BEGIN');
      await rival.query(
        `SELECT id FROM telemetry_source_assignments WHERE telemetry_source_id = 'S1' FOR NO KEY UPDATE`,
      );
      const pending = post(reading('e1', '2026-01-15T10:08:00Z'));
      await waitUntilBlocked('%FOR SHARE%');
      await rival.query(
        `UPDATE telemetry_source_assignments SET valid_to = '2026-01-15T10:05:00Z' WHERE telemetry_source_id = 'S1'`,
      );
      await rival.query('COMMIT');
      return pending;
    });
    expect(response.statusCode).toBe(422);
    expect(response.json()).toMatchObject({ code: 'OUTSIDE_ASSIGNMENT_WINDOW' });
    expect(await storedReadings()).toEqual([]);
  });
});

describe('GET /inverters/{assetId}/history (Flow C contracts 4 and 5)', () => {
  it('returns every reading of the asset from every source, oldest first by measured, received, id', async () => {
    await post(reading('e1', '2026-01-15T10:08:00Z', 40_000));
    await post(reading('e2', '2026-01-15T10:05:00Z', 38_000));
    await pin('2026-01-15T10:09:30Z');
    await post(reading('e3', '2026-01-15T10:05:00Z', 12_345)); // same measured, received later
    await post(reading('e4', '2026-01-15T10:05:00Z', 1)); // same measured and received, higher id
    await switchSource('S1', 'S4', '2026-01-15T10:09:10Z');
    await post(reading('e1', '2026-01-15T10:09:10Z', 300, 'S4'));
    await post(reading('x1', '2026-01-15T10:05:00Z', 5, 'S2')); // another asset
    const response = await view('A1', 'history');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      assetId: 'A1',
      readings: [
        { telemetrySourceId: 'S1', eventId: 'e2', powerKw: 38, measuredAt: '2026-01-15T10:05:00Z', receivedAt: '2026-01-15T10:09:00Z' },
        { telemetrySourceId: 'S1', eventId: 'e3', powerKw: 12.345, measuredAt: '2026-01-15T10:05:00Z', receivedAt: '2026-01-15T10:09:30Z' },
        { telemetrySourceId: 'S1', eventId: 'e4', powerKw: 0.001, measuredAt: '2026-01-15T10:05:00Z', receivedAt: '2026-01-15T10:09:30Z' },
        { telemetrySourceId: 'S1', eventId: 'e1', powerKw: 40, measuredAt: '2026-01-15T10:08:00Z', receivedAt: '2026-01-15T10:09:00Z' },
        { telemetrySourceId: 'S4', eventId: 'e1', powerKw: 0.3, measuredAt: '2026-01-15T10:09:10Z', receivedAt: '2026-01-15T10:09:30Z' },
      ],
    });
    expect(response.body).toContain('"powerKw":12.345');
  });

  it('is 200 with an empty list for an asset of the caller\'s tenant without readings', async () => {
    const response = await view('A2', 'history');
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ assetId: 'A2', readings: [] });
  });

  it('is 404 NOT_FOUND for another tenant\'s asset and a missing one, 403 for the gateway, 401 without a token', async () => {
    await post(reading('e1', '2026-01-15T10:08:00Z'));
    await register('B1', 'S7', TENANT_B, 'P-B');
    const cases = [
      ['A1', TENANT_B, 404, 'NOT_FOUND'],
      ['B1', TENANT_A, 404, 'NOT_FOUND'],
      ['NOPE', TENANT_A, 404, 'NOT_FOUND'],
      ['A1', GATEWAY, 403, 'FORBIDDEN'],
      ['A1', {}, 401, 'UNAUTHENTICATED'],
      ['A%201', TENANT_A, 400, 'INVALID_REQUEST'],
    ] as const;
    for (const [asset, headers, status, code] of cases) {
      const response = await view(asset, 'history', headers);
      expect(response.statusCode).toBe(status);
      expect(response.json()).toMatchObject({ code });
    }
  });
});

describe('GET /inverters/{assetId}/latest (Flow C)', () => {
  it('is the newest reading of the active source by measured_at, so a late reading does not replace it', async () => {
    await post(reading('e1', '2026-01-15T10:08:00Z', 40_000));
    await post(reading('e2', '2026-01-15T10:05:00Z', 38_000));
    const response = await view('A1', 'latest');
    expect(response.json()).toEqual({
      assetId: 'A1',
      telemetrySourceId: 'S1',
      powerKw: 40,
      measuredAt: '2026-01-15T10:08:00Z',
      status: 'FRESH',
      asOf: '2026-01-15T10:09:00Z',
    });
  });

  it('breaks a tie on measured_at by the later received_at, then the higher id (E-21)', async () => {
    await post(reading('e1', '2026-01-15T10:08:00Z', 1_000));
    await pin('2026-01-15T10:09:01Z');
    await post(reading('e2', '2026-01-15T10:08:00Z', 2_000));
    expect((await view('A1', 'latest')).json()).toMatchObject({ powerKw: 2 });
    await pin('2026-01-15T10:09:00Z');
    await post(reading('e3', '2026-01-15T10:08:00Z', 3_000)); // received earlier than e2: not latest
    expect((await view('A1', 'latest')).json()).toMatchObject({ powerKw: 2 });
    await pin('2026-01-15T10:09:01Z');
    await post(reading('e4', '2026-01-15T10:08:00Z', 4_000)); // same received as e2, higher id
    expect((await view('A1', 'latest')).json()).toMatchObject({ powerKw: 4 });
  });

  it('is FRESH up to exactly five minutes after measurement and STALE one microsecond later', async () => {
    await post(reading('e1', '2026-01-15T10:08:00Z'));
    await pin('2026-01-15T10:13:00Z');
    expect((await view('A1', 'latest')).json()).toMatchObject({ status: 'FRESH', asOf: '2026-01-15T10:13:00Z' });
    await pin('2026-01-15T10:13:00.000001Z');
    expect((await view('A1', 'latest')).json()).toMatchObject({
      status: 'STALE',
      powerKw: 40,
      measuredAt: '2026-01-15T10:08:00Z',
      asOf: '2026-01-15T10:13:00.000001Z',
    });
  });

  it('considers only the active assignment: after a source switch it is NO_READING (E-20)', async () => {
    await post(reading('e1', '2026-01-15T10:08:00Z'));
    await switchSource('S1', 'S4', '2026-01-15T10:08:30Z');
    expect((await view('A1', 'latest')).json()).toEqual({
      assetId: 'A1',
      telemetrySourceId: 'S4',
      powerKw: null,
      measuredAt: null,
      status: 'NO_READING',
      asOf: '2026-01-15T10:09:00Z',
    });
  });
});
