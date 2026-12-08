/**
 * Each constraint of blueprint §5.3 refuses a bad row. Every test runs inside a
 * transaction that is rolled back, and each bad statement runs behind a
 * savepoint, so a test can show both the good row and the refused one.
 */
import pg from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { connectionConfig, migrate } from '../../src/platform/db/index.js';
import { createDatabase } from './support/db.js';

const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };

let client: pg.Client;

beforeAll(async () => {
  const url = await createDatabase('it_constraints');
  await migrate(url, quiet);
  client = new pg.Client(connectionConfig(url));
  await client.connect();
});

afterAll(async () => {
  await client.end();
});

beforeEach(async () => {
  await client.query('BEGIN');
});

afterEach(async () => {
  await client.query('ROLLBACK');
});

async function sql<R extends pg.QueryResultRow = Record<string, unknown>>(
  text: string,
  values: unknown[] = [],
): Promise<R[]> {
  return (await client.query<R>(text, values)).rows;
}

interface Refusal {
  readonly code: string;
  readonly constraint: string;
}

/** Runs a statement that must fail, and returns the SQLSTATE and constraint name. */
async function refused(text: string, values: unknown[] = []): Promise<Refusal> {
  await client.query('SAVEPOINT bad_row');
  try {
    await client.query(text, values);
  } catch (error) {
    await client.query('ROLLBACK TO SAVEPOINT bad_row');
    const { code, constraint } = error as { code: string; constraint: string };
    return { code, constraint };
  }
  await client.query('ROLLBACK TO SAVEPOINT bad_row');
  throw new Error(`Statement was accepted but should have been refused: ${text}`);
}

async function asset(tenant: string, plant: string, assetId: string): Promise<string> {
  const [row] = await sql<{ id: string }>(
    `INSERT INTO inverter_assets (tenant_id, plant_id, asset_id, registered_at)
     VALUES ($1, $2, $3, '2026-01-15T10:00:00Z') RETURNING id`,
    [tenant, plant, assetId],
  );
  return row!.id;
}

async function assignment(
  tenant: string,
  assetPk: string,
  source: string,
  from: string,
  to: string | null = null,
): Promise<string> {
  const [row] = await sql<{ id: string }>(
    `INSERT INTO telemetry_source_assignments (tenant_id, asset_pk, telemetry_source_id, valid_from, valid_to)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [tenant, assetPk, source, from, to],
  );
  return row!.id;
}

const INSERT_READING = `INSERT INTO telemetry_readings
  (tenant_id, asset_pk, assignment_id, telemetry_source_id, event_id, measured_at, received_at, power_watts)
  VALUES ($1, $2, $3, $4, $5, '2026-01-15T10:08:00Z', '2026-01-15T10:09:00Z', $6)`;

describe('blueprint §5.3: rules the database enforces', () => {
  it('asset ID is unique within a tenant: UNIQUE (tenant_id, asset_id)', async () => {
    await asset('tenant-a', 'P-A', 'A1');
    expect(
      await refused(
        `INSERT INTO inverter_assets (tenant_id, plant_id, asset_id, registered_at)
         VALUES ('tenant-a', 'P-A', 'A1', '2026-01-15T10:01:00Z')`,
      ),
    ).toEqual({ code: '23505', constraint: 'inverter_assets_tenant_id_asset_id_key' });
    // The same asset ID in another tenant is allowed (E-22).
    await expect(asset('tenant-b', 'P-B', 'A1')).resolves.toBeTypeOf('string');
  });

  it('a source is active on one asset at most, across tenants and assets: ux_one_active_source', async () => {
    const a1 = await asset('tenant-a', 'P-A', 'A1');
    const b1 = await asset('tenant-b', 'P-B', 'B1');
    await assignment('tenant-a', a1, 'S1', '2026-01-15T10:00:00Z');
    // Two open windows of one source also overlap, but the unique index is the older of
    // the two and is checked first: a race on a source meets here (blueprint §5.5).
    expect(
      await refused(
        `INSERT INTO telemetry_source_assignments (tenant_id, asset_pk, telemetry_source_id, valid_from)
         VALUES ('tenant-b', $1, 'S1', '2026-01-15T11:00:00Z')`,
        [b1],
      ),
    ).toEqual({ code: '23505', constraint: 'ux_one_active_source' });
    // Another source on that asset is fine.
    await expect(assignment('tenant-b', b1, 'S2', '2026-01-15T11:00:00Z')).resolves.toBeTypeOf('string');
  });

  it('windows of one source never overlap, across tenants and assets: ex_source_windows', async () => {
    const a1 = await asset('tenant-a', 'P-A', 'A1');
    const b1 = await asset('tenant-b', 'P-B', 'B1');
    await assignment('tenant-a', a1, 'S1', '2026-01-15T10:00:00Z', '2026-01-15T10:30:00Z');
    const insert = `INSERT INTO telemetry_source_assignments (tenant_id, asset_pk, telemetry_source_id, valid_from, valid_to)
                    VALUES ('tenant-b', $1, 'S1', $2, $3)`;
    // A closed window that starts one microsecond inside the retired one.
    expect(await refused(insert, [b1, '2026-01-15T10:29:59.999999Z', '2026-01-15T10:45:00Z'])).toEqual({
      code: '23P01',
      constraint: 'ex_source_windows',
    });
    // An open window that starts inside the retired one (the clock moved backwards, E-33).
    expect(await refused(insert, [b1, '2026-01-15T10:29:59.999999Z', null])).toEqual({
      code: '23P01',
      constraint: 'ex_source_windows',
    });
    // A retired source may be assigned again (ADR-003): half-open windows that touch at T do not overlap.
    await expect(assignment('tenant-b', b1, 'S1', '2026-01-15T10:30:00Z')).resolves.toBeTypeOf('string');
  });

  it('a retired source may return to the asset it came from, with a gap between its windows', async () => {
    const a1 = await asset('tenant-a', 'P-A', 'A1');
    await assignment('tenant-a', a1, 'S1', '2026-01-15T10:00:00Z', '2026-01-15T10:21:00Z');
    await assignment('tenant-a', a1, 'S4', '2026-01-15T10:21:00Z', '2026-01-15T10:30:00Z');
    await expect(assignment('tenant-a', a1, 'S1', '2026-01-15T10:30:00Z')).resolves.toBeTypeOf('string');
  });

  it('one active source per asset: ux_one_active_assignment', async () => {
    const a1 = await asset('tenant-a', 'P-A', 'A1');
    await assignment('tenant-a', a1, 'S1', '2026-01-15T10:00:00Z');
    // Two open windows always overlap, so the exclusion constraint would refuse the row
    // first. Drop it inside this rolled-back transaction to prove the index on its own.
    await sql(
      'ALTER TABLE telemetry_source_assignments DROP CONSTRAINT telemetry_source_assignments_asset_pk_tstzrange_excl',
    );
    expect(
      await refused(
        `INSERT INTO telemetry_source_assignments (tenant_id, asset_pk, telemetry_source_id, valid_from)
         VALUES ('tenant-a', $1, 'S2', '2026-01-15T11:00:00Z')`,
        [a1],
      ),
    ).toEqual({ code: '23505', constraint: 'ux_one_active_assignment' });
  });

  it('windows are never empty: CHECK (valid_to > valid_from)', async () => {
    const a1 = await asset('tenant-a', 'P-A', 'A1');
    const insert = `INSERT INTO telemetry_source_assignments (tenant_id, asset_pk, telemetry_source_id, valid_from, valid_to)
                    VALUES ('tenant-a', $1, $2, '2026-01-15T10:00:00Z', $3)`;
    expect(await refused(insert, [a1, 'S1', '2026-01-15T10:00:00Z'])).toEqual({
      code: '23514',
      constraint: 'telemetry_source_assignments_check',
    });
    expect(await refused(insert, [a1, 'S1', '2026-01-15T09:59:59.999999Z'])).toEqual({
      code: '23514',
      constraint: 'telemetry_source_assignments_check',
    });
    // One microsecond is a valid window.
    await expect(sql(insert, [a1, 'S1', '2026-01-15T10:00:00.000001Z'])).resolves.toEqual([]);
  });

  it('windows of one asset never overlap: EXCLUDE USING gist', async () => {
    const a1 = await asset('tenant-a', 'P-A', 'A1');
    await assignment('tenant-a', a1, 'S1', '2026-01-15T10:00:00Z', '2026-01-15T10:30:00Z');
    expect(
      await refused(
        `INSERT INTO telemetry_source_assignments (tenant_id, asset_pk, telemetry_source_id, valid_from, valid_to)
         VALUES ('tenant-a', $1, 'S2', '2026-01-15T10:29:59.999999Z', '2026-01-15T10:45:00Z')`,
        [a1],
      ),
    ).toEqual({ code: '23P01', constraint: 'telemetry_source_assignments_asset_pk_tstzrange_excl' });
    // Half-open windows that touch at T do not overlap (K-1).
    await expect(assignment('tenant-a', a1, 'S2', '2026-01-15T10:30:00Z')).resolves.toBeTypeOf('string');
    // Windows of different assets may overlap.
    const a2 = await asset('tenant-a', 'P-A', 'A2');
    await expect(assignment('tenant-a', a2, 'S3', '2026-01-15T10:00:00Z')).resolves.toBeTypeOf('string');
  });

  it('one stored reading per (source, event): UNIQUE (telemetry_source_id, event_id)', async () => {
    const a1 = await asset('tenant-a', 'P-A', 'A1');
    const s1 = await assignment('tenant-a', a1, 'S1', '2026-01-15T10:00:00Z');
    await sql(INSERT_READING, ['tenant-a', a1, s1, 'S1', 'e1', 40_000]);
    expect(await refused(INSERT_READING, ['tenant-a', a1, s1, 'S1', 'e1', 41_000])).toEqual({
      code: '23505',
      constraint: 'telemetry_readings_telemetry_source_id_event_id_key',
    });
  });

  it('zero power is allowed, negative is not: CHECK (power_watts >= 0)', async () => {
    const a1 = await asset('tenant-a', 'P-A', 'A1');
    const s1 = await assignment('tenant-a', a1, 'S1', '2026-01-15T10:00:00Z');
    await expect(sql(INSERT_READING, ['tenant-a', a1, s1, 'S1', 'e0', 0])).resolves.toEqual([]);
    expect(await refused(INSERT_READING, ['tenant-a', a1, s1, 'S1', 'e1', -1])).toEqual({
      code: '23514',
      constraint: 'telemetry_readings_power_watts_check',
    });
  });

  describe('no row references another tenant\'s row: composite FKs on (tenant_id, ...)', () => {
    it('refuses an asset under another tenant\'s plant', async () => {
      expect(
        await refused(
          `INSERT INTO inverter_assets (tenant_id, plant_id, asset_id, registered_at)
           VALUES ('tenant-a', 'P-B', 'A1', '2026-01-15T10:00:00Z')`,
        ),
      ).toEqual({ code: '23503', constraint: 'inverter_assets_tenant_id_plant_id_fkey' });
    });

    it('refuses an assignment of another tenant\'s asset', async () => {
      const a1 = await asset('tenant-a', 'P-A', 'A1');
      expect(
        await refused(
          `INSERT INTO telemetry_source_assignments (tenant_id, asset_pk, telemetry_source_id, valid_from)
           VALUES ('tenant-b', $1, 'S1', '2026-01-15T10:00:00Z')`,
          [a1],
        ),
      ).toEqual({ code: '23503', constraint: 'telemetry_source_assignments_tenant_id_asset_pk_fkey' });
    });

    it('refuses a reading of another tenant\'s asset and assignment', async () => {
      const a1 = await asset('tenant-a', 'P-A', 'A1');
      const s1 = await assignment('tenant-a', a1, 'S1', '2026-01-15T10:00:00Z');
      const refusal = await refused(INSERT_READING, ['tenant-b', a1, s1, 'S1', 'e1', 1]);
      expect(refusal.code).toBe('23503');
      expect([
        'telemetry_readings_tenant_id_asset_pk_fkey',
        'telemetry_readings_tenant_id_assignment_id_fkey',
      ]).toContain(refusal.constraint);
    });

    it('refuses a reading whose assignment belongs to another tenant, even when the asset matches', async () => {
      const a1 = await asset('tenant-a', 'P-A', 'A1');
      const b1 = await asset('tenant-b', 'P-B', 'B1');
      const sb = await assignment('tenant-b', b1, 'SB', '2026-01-15T10:00:00Z');
      // Tenant and asset agree (tenant-a, A1); the assignment is tenant B's.
      expect(await refused(INSERT_READING, ['tenant-a', a1, sb, 'SB', 'e1', 1])).toEqual({
        code: '23503',
        constraint: 'telemetry_readings_tenant_id_assignment_id_fkey',
      });
    });
  });

  describe("a reading's asset and source are those of its assignment: FK (assignment_id, asset_pk, telemetry_source_id)", () => {
    it('refuses a reading whose source is not the assignment\'s source', async () => {
      const a1 = await asset('tenant-a', 'P-A', 'A1');
      const s1 = await assignment('tenant-a', a1, 'S1', '2026-01-15T10:00:00Z');
      expect(await refused(INSERT_READING, ['tenant-a', a1, s1, 'S9', 'e1', 1])).toEqual({
        code: '23503',
        constraint: 'telemetry_readings_assignment_id_asset_pk_telemetry_source_fkey',
      });
    });

    it('refuses a reading whose asset is not the assignment\'s asset', async () => {
      const a1 = await asset('tenant-a', 'P-A', 'A1');
      const a2 = await asset('tenant-a', 'P-A', 'A2');
      const s1 = await assignment('tenant-a', a1, 'S1', '2026-01-15T10:00:00Z');
      expect(await refused(INSERT_READING, ['tenant-a', a2, s1, 'S1', 'e1', 1])).toEqual({
        code: '23503',
        constraint: 'telemetry_readings_assignment_id_asset_pk_telemetry_source_fkey',
      });
    });
  });
});
