/**
 * Concurrency and failure (M6, NFR-3) against a real PostgreSQL, through the
 * HTTP endpoints of the app:
 *
 * - E-21: readings tied on measured_at are ordered by received_at, then id.
 * - E-23: many ingestions racing repeated replacements of one asset are
 *   serialised by the locks of §5.5 without a deadlock, and every stored
 *   reading lies inside its assignment's window.
 * - E-27: a transaction PostgreSQL aborts with 40P01 or 40001 is retried at
 *   most three times, then the request is 500 INTERNAL and nothing changed.
 *   A real deadlock is provoked once; the retry limit is driven by a trigger
 *   that makes PostgreSQL abort the first N attempts with the given SQLSTATE.
 */
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectionConfig, transactionRetries } from '../../src/platform/db/index.js';
import { createLogger } from '../../src/platform/logging/index.js';
import {
  MICROS_PER_MINUTE,
  MICROS_PER_SECOND,
  formatInstant,
  parseDatabaseInstant,
  parseInstant,
  type Instant,
} from '../../src/platform/time/index.js';
import { createServer, type Server } from '../../src/server.js';
import { createDatabase, testConfig } from './support/db.js';

const TENANT_A = { authorization: 'Bearer tenant-a-token' };
const GATEWAY = { authorization: 'Bearer telemetry-gateway-token' };

let server: Server;
let url: string;

beforeAll(async () => {
  url = await createDatabase('it_concurrency');
  const admin = new pg.Client(connectionConfig(url));
  await admin.connect();
  try {
    // The app's sessions detect a deadlock after 2 s; the rival session of the
    // deadlock test waits far longer, so the app's transaction is the victim.
    await admin.query(`ALTER DATABASE it_concurrency SET deadlock_timeout = '2s'`);
  } finally {
    await admin.end();
  }
  server = await createServer(testConfig(url, 'test'), createLogger('silent'), { migrationAttempts: 1 });
  await server.migrate();
  await server.pool.query(`CREATE TABLE fault_plan (failures int NOT NULL, sql_state text NOT NULL)`);
  await server.pool.query(`CREATE SEQUENCE fault_attempts`);
  // nextval is not rolled back, so the sequence counts every attempt, failed or not.
  await server.pool.query(`
    CREATE FUNCTION inject_fault() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      plan fault_plan;
    BEGIN
      SELECT * INTO plan FROM fault_plan;
      IF nextval('fault_attempts') <= plan.failures THEN
        RAISE EXCEPTION 'injected %', plan.sql_state USING ERRCODE = plan.sql_state;
      END IF;
      RETURN NEW;
    END $$`);
});

afterAll(async () => {
  await server.close();
});

function instant(text: string): Instant {
  const value = parseInstant(text);
  if (value === undefined) {
    throw new Error(`Not an instant: ${text}`);
  }
  return value;
}

async function pin(now: string | Instant): Promise<void> {
  const text = typeof now === 'string' ? now : formatInstant(now);
  const response = await server.app.inject({ method: 'PUT', url: '/_test/clock', payload: { now: text } });
  expect(response.statusCode).toBe(200);
}

function register(assetId: string, telemetrySourceId: string) {
  return server.app.inject({
    method: 'POST',
    url: '/plants/P-A/inverters',
    headers: TENANT_A,
    payload: { assetId, telemetrySourceId },
  });
}

function replace(assetId: string, newTelemetrySourceId: string) {
  return server.app.inject({
    method: 'POST',
    url: `/inverters/${assetId}/replace`,
    headers: TENANT_A,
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

function view(assetId: string, what: 'latest' | 'history') {
  return server.app.inject({ method: 'GET', url: `/inverters/${assetId}/${what}`, headers: TENANT_A });
}

interface Window {
  source: string;
  from: Instant;
  to: Instant | null;
}

/** Every assignment window of an asset, oldest first. */
async function windowsOf(assetId: string): Promise<Window[]> {
  const { rows } = await server.pool.query<{ telemetry_source_id: string; valid_from: string; valid_to: string | null }>(
    `SELECT s.telemetry_source_id, s.valid_from, s.valid_to
     FROM telemetry_source_assignments s JOIN inverter_assets a ON a.id = s.asset_pk
     WHERE a.asset_id = $1
     ORDER BY s.valid_from, s.id`,
    [assetId],
  );
  return rows.map((row) => ({
    source: row.telemetry_source_id,
    from: parseDatabaseInstant(row.valid_from),
    to: row.valid_to === null ? null : parseDatabaseInstant(row.valid_to),
  }));
}

/** Every stored reading as `source/event`. */
async function storedReadings(): Promise<string[]> {
  const { rows } = await server.pool.query<{ key: string }>(
    `SELECT telemetry_source_id || '/' || event_id AS key FROM telemetry_readings ORDER BY id`,
  );
  return rows.map((row) => row.key);
}

/** Readings stored outside their assignment's window, or against another source or asset than it. */
async function readingsOutsideTheirWindow(): Promise<unknown[]> {
  const { rows } = await server.pool.query<Record<string, unknown>>(
    `SELECT r.telemetry_source_id, r.event_id, r.measured_at, s.telemetry_source_id AS window_source,
            s.valid_from, s.valid_to
     FROM telemetry_readings r JOIN telemetry_source_assignments s ON s.id = r.assignment_id
     WHERE NOT (s.valid_from <= r.measured_at AND (s.valid_to IS NULL OR r.measured_at < s.valid_to))
        OR s.telemetry_source_id <> r.telemetry_source_id
        OR s.asset_pk <> r.asset_pk
        OR s.tenant_id <> r.tenant_id`,
  );
  return rows;
}

async function snapshot(): Promise<unknown> {
  const tables = ['inverter_assets', 'telemetry_source_assignments', 'telemetry_readings'];
  const result: Record<string, unknown[]> = {};
  for (const table of tables) {
    result[table] = (await server.pool.query(`SELECT * FROM ${table} ORDER BY id`)).rows;
  }
  return result;
}

/** Retries of the app's pool since `before`, by SQLSTATE; only the ones that grew. */
function retriesSince(before: Record<string, number>): Record<string, number> {
  const delta: Record<string, number> = {};
  for (const [state, count] of Object.entries(transactionRetries(server.pool))) {
    const grown = count - (before[state] ?? 0);
    if (grown !== 0) {
      delta[state] = grown;
    }
  }
  return delta;
}

beforeEach(async () => {
  expect((await server.app.inject({ method: 'POST', url: '/_test/reset' })).statusCode).toBe(204);
  await pin('2026-01-15T10:00:00Z');
  expect((await register('A1', 'S1')).statusCode).toBe(201);
});

describe('E-21: readings tied on measured_at', () => {
  it('latest is the later received_at, then the higher id; history orders the same way, oldest first', async () => {
    // e0 is measured earlier but received last: never latest, first in history.
    await pin('2026-01-15T10:09:30Z');
    expect((await post('S1', 'e0', '2026-01-15T10:07:00Z', 500)).statusCode).toBe(201);
    await pin('2026-01-15T10:09:01Z');
    expect((await post('S1', 'e1', '2026-01-15T10:08:00Z', 1_000)).statusCode).toBe(201);
    await pin('2026-01-15T10:09:00Z');
    expect((await post('S1', 'e2', '2026-01-15T10:08:00Z', 2_000)).statusCode).toBe(201); // higher id, earlier received
    await pin('2026-01-15T10:09:01Z');
    expect((await post('S1', 'e3', '2026-01-15T10:08:00Z', 3_000)).statusCode).toBe(201); // same received as e1, higher id

    const latest = await view('A1', 'latest');
    expect(latest.json()).toMatchObject({ powerKw: 3, measuredAt: '2026-01-15T10:08:00Z' });

    const history = await view('A1', 'history');
    expect(
      (history.json<{ readings: { eventId: string; receivedAt: string }[] }>()).readings.map((r) => [
        r.eventId,
        r.receivedAt,
      ]),
    ).toEqual([
      ['e0', '2026-01-15T10:09:30Z'],
      ['e2', '2026-01-15T10:09:00Z'],
      ['e1', '2026-01-15T10:09:01Z'],
      ['e3', '2026-01-15T10:09:01Z'],
    ]);
  });

  it('a microsecond of received_at decides before the id', async () => {
    await pin('2026-01-15T10:09:00.000001Z');
    expect((await post('S1', 'e1', '2026-01-15T10:08:00Z', 1_000)).statusCode).toBe(201);
    await pin('2026-01-15T10:09:00Z');
    expect((await post('S1', 'e2', '2026-01-15T10:08:00Z', 2_000)).statusCode).toBe(201);
    expect((await view('A1', 'latest')).json()).toMatchObject({ powerKw: 1 });
  });
});

describe('E-23: ingestion racing repeated replacements of one asset', () => {
  it('never deadlocks, never fails, and stores every reading inside its window', async () => {
    const retriesBefore = transactionRetries(server.pool);
    const start = instant('2026-01-15T10:00:00Z');
    const sources = ['S1'];
    const requests: { source: string; event: string; measured: Instant; status: number; code?: string }[] = [];
    const replacements: { round: number; status: number; code?: string }[] = [];
    const rounds = 12;
    const readingsPerRound = 48;

    for (let round = 1; round <= rounds; round += 1) {
      const t = start + BigInt(round) * MICROS_PER_MINUTE;
      await pin(t);
      const active = sources[sources.length - 1] ?? 'S1';
      const next = `N${String(round)}`;
      // Odd rounds race readings of the active source measured at and after T
      // against the replacement: whichever commits first decides (409 or 422).
      const racing = round % 2 === 1;
      const planned: { source: string; event: string; measured: Instant }[] = [];
      for (let n = 0; n < readingsPerRound; n += 1) {
        const event = `r${String(round)}-${String(n)}`;
        if (n % 3 === 0) {
          const offsets = racing ? [0n, 10n * MICROS_PER_SECOND, -1n, -30n * MICROS_PER_SECOND] : [-1n, -20n * MICROS_PER_SECOND];
          planned.push({ source: active, event, measured: t + (offsets[n % offsets.length] ?? 0n) });
        } else {
          // Every source ever assigned, measured across the last few windows:
          // some inside the source's window, some outside it.
          const source = sources[n % sources.length] ?? 'S1';
          planned.push({ source, event, measured: t - BigInt(n) * 7n * MICROS_PER_SECOND });
        }
      }
      const half = readingsPerRound / 2;
      const sent = planned.map(async (reading) => {
        const response = await post(reading.source, reading.event, formatInstant(reading.measured));
        const body = response.json<{ code?: string }>();
        requests.push({ ...reading, status: response.statusCode, code: body.code });
      });
      const replacement = (async () => {
        const response = await replace('A1', next);
        replacements.push({ round, status: response.statusCode, code: response.json<{ code?: string }>().code });
        if (response.statusCode === 200) {
          sources.push(next);
        }
      })();
      await Promise.all([...sent.slice(0, half), replacement, ...sent.slice(half)]);
      if (!racing) {
        expect(replacements[replacements.length - 1]).toEqual({ round, status: 200, code: undefined });
      }
    }

    // No request failed: readings are accepted or outside their window; a
    // replacement either succeeds or loses to a reading at or after T.
    for (const request of requests) {
      expect([201, 422]).toContain(request.status);
      if (request.status === 422) {
        expect(request.code).toBe('OUTSIDE_ASSIGNMENT_WINDOW');
      }
    }
    for (const replacement of replacements) {
      expect([200, 409]).toContain(replacement.status);
      if (replacement.status === 409) {
        expect(replacement.code).toBe('REPLACEMENT_CONFLICT');
      }
    }
    expect(replacements.filter((r) => r.status === 200).length).toBeGreaterThanOrEqual(rounds / 2);

    // No transaction was aborted with a deadlock or a serialisation failure.
    expect(retriesSince(retriesBefore)).toEqual({});

    // Every stored reading lies inside its assignment's window (K-1).
    expect(await readingsOutsideTheirWindow()).toEqual([]);

    // The windows of A1 form one chain [from, to) with exactly one open window.
    const windows = await windowsOf('A1');
    expect(windows.map((w) => w.source)).toEqual(sources);
    windows.forEach((window, index) => {
      const following = windows[index + 1];
      expect(window.to).toBe(following === undefined ? null : following.from);
    });

    // A reading was accepted exactly when it lies in its source's final window:
    // a window only ever shrinks, so a refused reading is outside it for good.
    const finalWindow = new Map(windows.map((w) => [w.source, w]));
    const expectedStored: string[] = [];
    for (const request of requests) {
      const window = finalWindow.get(request.source);
      const inside =
        window !== undefined && window.from <= request.measured && (window.to === null || request.measured < window.to);
      expect({ ...request, inside }).toMatchObject({ inside: request.status === 201 });
      if (inside) {
        expectedStored.push(`${request.source}/${request.event}`);
      }
    }
    expect((await storedReadings()).sort()).toEqual(expectedStored.sort());
  }, 120_000);

  it('holds when the asset swings between two sources, each retired and assigned again (ADR-003)', async () => {
    const retriesBefore = transactionRetries(server.pool);
    const start = instant('2026-01-15T10:00:00Z');
    let active = 'S1';
    const assigned = new Set(['S1']);
    const requests: { source: string; event: string; measured: Instant; status: number; code?: string }[] = [];
    const replacements: { round: number; status: number; code?: string }[] = [];
    const rounds = 12;
    const readingsPerRound = 36;

    for (let round = 1; round <= rounds; round += 1) {
      const t = start + BigInt(round) * MICROS_PER_MINUTE;
      await pin(t);
      const current = active;
      const next = current === 'S1' ? 'S2' : 'S1';
      // Odd rounds race readings of the active source measured at and after T
      // against the replacement: whichever commits first decides (409 or 422).
      const racing = round % 2 === 1;
      const planned: { source: string; event: string; measured: Instant }[] = [];
      for (let n = 0; n < readingsPerRound; n += 1) {
        const event = `s${String(round)}-${String(n)}`;
        const earlier = t - 1n - BigInt(n) * 11n * MICROS_PER_SECOND;
        if (n % 3 === 0) {
          const offsets = racing ? [0n, 10n * MICROS_PER_SECOND, -1n, -30n * MICROS_PER_SECOND] : [-1n, -20n * MICROS_PER_SECOND];
          planned.push({ source: current, event, measured: t + (offsets[n % offsets.length] ?? 0n) });
        } else if (n % 3 === 1 && assigned.has(next)) {
          // The source about to return, measured before T: inside one of its
          // earlier windows, or between two of them.
          planned.push({ source: next, event, measured: earlier });
        } else {
          // The active source, measured across its earlier windows and the gaps between them.
          planned.push({ source: current, event, measured: earlier });
        }
      }
      const half = readingsPerRound / 2;
      const sent = planned.map(async (reading) => {
        const response = await post(reading.source, reading.event, formatInstant(reading.measured));
        requests.push({ ...reading, status: response.statusCode, code: response.json<{ code?: string }>().code });
      });
      const replacement = (async () => {
        const response = await replace('A1', next);
        replacements.push({ round, status: response.statusCode, code: response.json<{ code?: string }>().code });
        if (response.statusCode === 200) {
          assigned.add(next);
          active = next;
        }
      })();
      await Promise.all([...sent.slice(0, half), replacement, ...sent.slice(half)]);
      if (!racing) {
        expect(replacements[replacements.length - 1]).toEqual({ round, status: 200, code: undefined });
      }
    }

    for (const request of requests) {
      expect([201, 422]).toContain(request.status);
      if (request.status === 422) {
        expect(request.code).toBe('OUTSIDE_ASSIGNMENT_WINDOW');
      }
    }
    for (const replacement of replacements) {
      expect([200, 409]).toContain(replacement.status);
      if (replacement.status === 409) {
        expect(replacement.code).toBe('REPLACEMENT_CONFLICT');
      }
    }
    expect(retriesSince(retriesBefore)).toEqual({});
    expect(await readingsOutsideTheirWindow()).toEqual([]);

    // The windows of A1 form one chain [from, to) that alternates S1, S2, S1, ... with one open window.
    const windows = await windowsOf('A1');
    expect(windows.length).toBeGreaterThan(rounds / 2);
    windows.forEach((window, index) => {
      const following = windows[index + 1];
      expect(window.source).toBe(index % 2 === 0 ? 'S1' : 'S2');
      expect(window.to).toBe(following === undefined ? null : following.from);
    });

    // A reading was accepted exactly when one of the final windows of its source holds it. A closed
    // window never changes, the open one only shrinks, and a window that opens later starts after
    // every reading sent before it, so a refused reading stays outside for good.
    const holding = (request: { source: string; measured: Instant }): number =>
      windows.findIndex(
        (w) => w.source === request.source && w.from <= request.measured && (w.to === null || request.measured < w.to),
      );
    const lastWindowOf = (source: string): number => windows.map((w) => w.source).lastIndexOf(source);
    const expectedStored: string[] = [];
    let storedInAnEarlierWindow = 0;
    let refusedBetweenWindows = 0;
    for (const request of requests) {
      const index = holding(request);
      expect({ ...request, inside: index >= 0 }).toMatchObject({ inside: request.status === 201 });
      if (index >= 0) {
        expectedStored.push(`${request.source}/${request.event}`);
        storedInAnEarlierWindow += index < lastWindowOf(request.source) ? 1 : 0;
      } else if (windows.some((w) => w.source === request.source && w.from > request.measured)) {
        refusedBetweenWindows += windows.some((w) => w.source === request.source && w.from < request.measured) ? 1 : 0;
      }
    }
    expect((await storedReadings()).sort()).toEqual(expectedStored.sort());
    // The run did exercise a source with several windows.
    expect(storedInAnEarlierWindow).toBeGreaterThan(0);
    expect(refusedBetweenWindows).toBeGreaterThan(0);
  }, 120_000);

  it('readings that arrive while a replacement holds the window wait for it and are judged against the closed window', async () => {
    // The free race above rarely lands a reading between the replacement's
    // close of the window and its commit. Here a rival transaction holds that
    // moment open: it claims the new source uncommitted, so the replacement
    // has locked the asset and the old assignment, read T, closed the old
    // window, and now waits on the unique index of the source. Readings sent
    // then must wait for the replacement (FOR SHARE vs FOR NO KEY UPDATE) and
    // see the closed window once it commits.
    const retriesBefore = transactionRetries(server.pool);
    const start = instant('2026-01-15T10:00:00Z');
    const sources = ['S1'];
    const rival = new pg.Client(connectionConfig(url));
    const monitor = new pg.Client(connectionConfig(url));
    await rival.connect();
    await monitor.connect();
    try {
      for (let round = 1; round <= 5; round += 1) {
        const t = start + BigInt(round) * MICROS_PER_MINUTE;
        await pin(t);
        const active = sources[sources.length - 1] ?? 'S1';
        const retired = sources[0] ?? 'S1';
        const next = `M${String(round)}`;

        await rival.query('BEGIN');
        const { rows } = await rival.query<{ id: string }>(
          `INSERT INTO inverter_assets (tenant_id, plant_id, asset_id, registered_at)
           VALUES ('tenant-a', 'P-A', $1, $2) RETURNING id`,
          [`X${String(round)}`, formatInstant(t)],
        );
        await rival.query(
          `INSERT INTO telemetry_source_assignments (tenant_id, asset_pk, telemetry_source_id, valid_from)
           VALUES ('tenant-a', $1, $2, $3)`,
          [rows[0]?.id, next, formatInstant(t)],
        );
        const replacing = replace('A1', next);
        await waitFor(monitor, 'the replacement to wait on the new source', async () =>
          (await lockWaiters(monitor, '%INSERT INTO telemetry_source_assignments%')) === 1,
        );

        const offsets = [-30n * MICROS_PER_SECOND, -1n, 0n, 1n, 5n * MICROS_PER_SECOND, -10n * MICROS_PER_SECOND];
        const planned = [
          ...offsets.map((offset, n) => ({ source: active, event: `w${String(round)}-${String(n)}`, measured: t + offset })),
          { source: retired, event: `w${String(round)}-old`, measured: t - 90n * MICROS_PER_SECOND },
          { source: retired, event: `w${String(round)}-older`, measured: start - MICROS_PER_SECOND },
        ];
        let done = 0;
        const sent = planned.map(async (reading) => {
          const response = await post(reading.source, reading.event, formatInstant(reading.measured));
          done += 1;
          return { ...reading, status: response.statusCode, code: response.json<{ code?: string }>().code };
        });
        // Each reading has either finished or is waiting on a row lock.
        await waitFor(monitor, 'every reading to finish or wait on a lock', async () =>
          done + (await lockWaiters(monitor, '%FROM telemetry_source_assignments%FOR SHARE%')) === planned.length,
        );
        await rival.query('ROLLBACK');

        const response = await withinSeconds(replacing, 20, 'the replacement never finished');
        expect(response.statusCode).toBe(200);
        expect(response.json()).toMatchObject({ previousTelemetrySourceId: active, telemetrySourceId: next });
        sources.push(next);
        const results = await withinSeconds(Promise.all(sent), 20, 'a reading never finished');
        const windows = new Map((await windowsOf('A1')).map((w) => [w.source, w]));
        for (const result of results) {
          const window = windows.get(result.source);
          const inside =
            window !== undefined && window.from <= result.measured && (window.to === null || result.measured < window.to);
          expect({ ...result, inside }).toMatchObject(
            inside ? { status: 201 } : { status: 422, code: 'OUTSIDE_ASSIGNMENT_WINDOW' },
          );
        }
        // Measured at or after T on the old source: refused, so the old window stays [from, T).
        expect(results.filter((r) => r.source === active && r.measured >= t).map((r) => r.status)).toEqual([422, 422, 422]);
      }
    } finally {
      await rival.end();
      await monitor.end();
    }
    expect(retriesSince(retriesBefore)).toEqual({});
    expect(await readingsOutsideTheirWindow()).toEqual([]);
    expect((await windowsOf('A1')).map((w) => w.source)).toEqual(sources);
  }, 120_000);
});

describe('E-27: retry on 40P01 and 40001', () => {
  async function armDatabaseFault(table: string, failures: number, sqlState: string): Promise<void> {
    await server.pool.query('DELETE FROM fault_plan');
    await server.pool.query('INSERT INTO fault_plan VALUES ($1, $2)', [failures, sqlState]);
    await server.pool.query('ALTER SEQUENCE fault_attempts RESTART');
    await server.pool.query(
      `CREATE TRIGGER inject_fault BEFORE INSERT ON ${table} FOR EACH ROW EXECUTE FUNCTION inject_fault()`,
    );
    armedOn = table;
  }

  /** How many attempts reached the trigger since it was armed. */
  async function attempts(): Promise<number> {
    const { rows } = await server.pool.query<{ last_value: string; is_called: boolean }>(
      'SELECT last_value, is_called FROM fault_attempts',
    );
    const row = rows[0];
    return row?.is_called === true ? Number(row.last_value) : 0;
  }

  let armedOn: string | undefined;

  afterEach(async () => {
    if (armedOn !== undefined) {
      await server.pool.query(`DROP TRIGGER inject_fault ON ${armedOn}`);
      armedOn = undefined;
    }
  });

  beforeEach(async () => {
    await pin('2026-01-15T10:21:00Z');
  });

  describe('replacement (Flow D)', () => {
    it.each(['40P01', '40001'])('succeeds after three retries of %s', async (sqlState) => {
      const before = transactionRetries(server.pool);
      await armDatabaseFault('telemetry_source_assignments', 3, sqlState);
      const response = await replace('A1', 'S4');
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({
        assetId: 'A1',
        previousTelemetrySourceId: 'S1',
        telemetrySourceId: 'S4',
        replacedAt: '2026-01-15T10:21:00Z',
      });
      expect(await attempts()).toBe(4);
      expect(retriesSince(before)).toEqual({ [sqlState]: 3 });
      expect((await windowsOf('A1')).map((w) => [w.source, w.from, w.to])).toEqual([
        ['S1', instant('2026-01-15T10:00:00Z'), instant('2026-01-15T10:21:00Z')],
        ['S4', instant('2026-01-15T10:21:00Z'), null],
      ]);
    });

    it.each(['40P01', '40001'])('gives up after the third retry of %s: 500 INTERNAL, nothing changed', async (sqlState) => {
      const unchanged = await snapshot();
      const before = transactionRetries(server.pool);
      await armDatabaseFault('telemetry_source_assignments', 4, sqlState);
      const response = await replace('A1', 'S4');
      expect(response.statusCode).toBe(500);
      expect(response.json()).toEqual({ code: 'INTERNAL', message: 'Internal error.' });
      expect(await attempts()).toBe(4);
      expect(retriesSince(before)).toEqual({ [sqlState]: 3 });
      expect(await snapshot()).toEqual(unchanged);
      // The old source still feeds the asset; the new one was never assigned.
      expect((await post('S1', 'e1', '2026-01-15T10:21:00Z')).statusCode).toBe(201);
      expect((await post('S4', 'e2', '2026-01-15T10:21:00Z')).json()).toMatchObject({ code: 'UNKNOWN_SOURCE' });
    });

    it('does not retry another class-40 error (40002)', async () => {
      const unchanged = await snapshot();
      const before = transactionRetries(server.pool);
      await armDatabaseFault('telemetry_source_assignments', 1, '40002');
      const response = await replace('A1', 'S4');
      expect(response.statusCode).toBe(500);
      expect(await attempts()).toBe(1);
      expect(retriesSince(before)).toEqual({});
      expect(await snapshot()).toEqual(unchanged);
    });

    it('retries a real deadlock and then succeeds', async () => {
      const before = transactionRetries(server.pool);
      const rival = new pg.Client(connectionConfig(url));
      await rival.connect();
      try {
        // The rival plays an ingestion in flight: it holds S1's assignment FOR SHARE.
        await rival.query('BEGIN');
        await rival.query(`SET LOCAL deadlock_timeout = '60s'`);
        await rival.query(`SELECT id FROM telemetry_source_assignments WHERE telemetry_source_id = 'S1' FOR SHARE`);
        // The replacement locks the asset, then waits for the assignment.
        const replacing = replace('A1', 'S4');
        await waitUntilBlocked('%valid_to IS NULL%FOR NO KEY UPDATE%');
        // The rival now asks for the asset row: a cycle. PostgreSQL aborts the
        // replacement with 40P01 (its deadlock_timeout expires first), which
        // releases the asset row to the rival.
        await withinSeconds(
          rival.query(`SELECT id FROM inverter_assets WHERE asset_id = 'A1' FOR NO KEY UPDATE`),
          20,
          'the rival never got the asset row: no deadlock was detected',
        );
        await rival.query('COMMIT');
        const response = await withinSeconds(replacing, 20, 'the retried replacement never finished');
        expect(response.statusCode).toBe(200);
        expect(response.json()).toMatchObject({ telemetrySourceId: 'S4', replacedAt: '2026-01-15T10:21:00Z' });
      } finally {
        await rival.end();
      }
      expect(retriesSince(before)).toEqual({ '40P01': 1 });
      expect((await windowsOf('A1')).map((w) => w.source)).toEqual(['S1', 'S4']);
    }, 60_000);
  });

  describe('ingestion (Flow B)', () => {
    it('succeeds after three retries and stores the reading once', async () => {
      const before = transactionRetries(server.pool);
      await armDatabaseFault('telemetry_readings', 3, '40001');
      const response = await post('S1', 'e1', '2026-01-15T10:20:00Z', 40_000);
      expect(response.statusCode).toBe(201);
      expect(await attempts()).toBe(4);
      expect(retriesSince(before)).toEqual({ '40001': 3 });
      expect(await storedReadings()).toEqual(['S1/e1']);
    });

    it('gives up after the third retry: 500 INTERNAL, nothing stored', async () => {
      const before = transactionRetries(server.pool);
      await armDatabaseFault('telemetry_readings', 4, '40P01');
      const response = await post('S1', 'e1', '2026-01-15T10:20:00Z', 40_000);
      expect(response.statusCode).toBe(500);
      expect(response.json()).toEqual({ code: 'INTERNAL', message: 'Internal error.' });
      expect(await attempts()).toBe(4);
      expect(retriesSince(before)).toEqual({ '40P01': 3 });
      expect(await storedReadings()).toEqual([]);
    });
  });

  describe('registration (Flow A)', () => {
    it('succeeds after three retries', async () => {
      const before = transactionRetries(server.pool);
      await armDatabaseFault('inverter_assets', 3, '40P01');
      expect((await register('A2', 'S2')).statusCode).toBe(201);
      expect(await attempts()).toBe(4);
      expect(retriesSince(before)).toEqual({ '40P01': 3 });
      expect((await windowsOf('A2')).map((w) => w.source)).toEqual(['S2']);
    });

    it('gives up after the third retry: 500 INTERNAL, nothing stored', async () => {
      const unchanged = await snapshot();
      await armDatabaseFault('inverter_assets', 4, '40001');
      const response = await register('A2', 'S2');
      expect(response.statusCode).toBe(500);
      expect(await attempts()).toBe(4);
      expect(await snapshot()).toEqual(unchanged);
    });
  });
});

/** Waits (bounded) until a statement matching `pattern` waits on a lock. */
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
      throw new Error(`No statement matching ${pattern} ever waited on a lock.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

/** Statements matching `pattern` that wait on a lock, seen from a client outside the app's pool. */
async function lockWaiters(client: pg.Client, pattern: string): Promise<number> {
  const { rows } = await client.query<{ n: string }>(
    `SELECT count(*) AS n FROM pg_stat_activity
     WHERE wait_event_type = 'Lock' AND query LIKE $1 AND datname = current_database()`,
    [pattern],
  );
  return Number(rows[0]?.n);
}

/** Waits (bounded, about five seconds) until `condition` holds. */
async function waitFor(client: pg.Client, what: string, condition: () => Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 500; attempt += 1) {
    if (await condition()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  const activity = await client.query(
    `SELECT state, wait_event_type, wait_event, query FROM pg_stat_activity WHERE datname = current_database()`,
  );
  throw new Error(`Timed out waiting for ${what}: ${JSON.stringify(activity.rows)}`);
}

/** Fails instead of hanging. */
function withinSeconds<T>(promise: Promise<T>, seconds: number, what: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_resolve, reject) => setTimeout(() => reject(new Error(what)), seconds * 1_000)),
  ]);
}
