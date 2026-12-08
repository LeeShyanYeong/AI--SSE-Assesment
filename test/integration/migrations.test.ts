import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createPool, migrate, withTransaction } from '../../src/platform/db/index.js';
import { parseDatabaseInstant } from '../../src/platform/time/index.js';
import { createDatabase } from './support/db.js';

const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };

let url: string;
let pool: pg.Pool;

beforeAll(async () => {
  url = await createDatabase('it_migrations');
  pool = createPool(url);
});

afterAll(async () => {
  await pool.end();
});

describe('migrations on an empty database', () => {
  it('apply the schema, the seed and the source reassignment change, in order', async () => {
    expect(await migrate(url, quiet)).toEqual([
      '1765000000001_schema',
      '1765000000002_seed',
      '1765000000003_source_reassignment',
    ]);
  });

  it('check ux_one_active_source before ex_source_windows on insert: the index is the older of the two', async () => {
    // PostgreSQL checks the indexes of an INSERT in creation (OID) order. Two requests that claim one
    // source must meet at the unique index, where the second waits and then fails, not at the
    // exclusion constraint, where each would wait for the other (blueprint §5.5).
    const { rows } = await pool.query<{ relname: string }>(
      `SELECT c.relname FROM pg_class c
       WHERE c.relname IN ('ux_one_active_source', 'ex_source_windows') ORDER BY c.oid`,
    );
    expect(rows.map((row) => row.relname)).toEqual(['ux_one_active_source', 'ex_source_windows']);
  });

  it('create every table of blueprint §5.2', async () => {
    const { rows } = await pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables
       WHERE table_schema = 'public' AND table_name <> 'pgmigrations' ORDER BY table_name`,
    );
    expect(rows.map((row) => row.table_name)).toEqual([
      'inverter_assets',
      'plants',
      'telemetry_readings',
      'telemetry_source_assignments',
      'tenants',
    ]);
  });

  it('enable btree_gist for the no-overlap constraint', async () => {
    const { rowCount } = await pool.query(`SELECT 1 FROM pg_extension WHERE extname = 'btree_gist'`);
    expect(rowCount).toBe(1);
  });

  it('store every time column as TIMESTAMPTZ (blueprint §5.6 contract 2)', async () => {
    const { rows } = await pool.query<{ column_name: string; data_type: string }>(
      `SELECT column_name, data_type FROM information_schema.columns
       WHERE table_schema = 'public' AND column_name IN ('registered_at', 'valid_from', 'valid_to', 'measured_at', 'received_at')`,
    );
    expect(rows).toHaveLength(5);
    expect(new Set(rows.map((row) => row.data_type))).toEqual(new Set(['timestamp with time zone']));
  });

  it('seed Tenant A with plant P-A and Tenant B with plant P-B', async () => {
    const { rows } = await pool.query(
      'SELECT p.tenant_id, t.name AS tenant, p.plant_id FROM plants p JOIN tenants t USING (tenant_id) ORDER BY p.tenant_id',
    );
    expect(rows).toEqual([
      { tenant_id: 'tenant-a', tenant: 'Tenant A', plant_id: 'P-A' },
      { tenant_id: 'tenant-b', tenant: 'Tenant B', plant_id: 'P-B' },
    ]);
  });

  it('are versioned: a second run applies nothing', async () => {
    expect(await migrate(url, quiet)).toEqual([]);
  });
});

describe('connections', () => {
  it('use time zone UTC and return timestamptz as microsecond text', async () => {
    const { rows } = await pool.query<{ zone: string; at: string }>(
      `SELECT current_setting('TimeZone') AS zone, '2026-01-15T18:08:00.1234567+08:00'::timestamptz AS at`,
    );
    expect(rows[0]?.zone).toBe('UTC');
    expect(rows[0]?.at).toBe('2026-01-15 10:08:00.123457+00');
    // PostgreSQL rounds the seventh digit on input; the app truncates before it sends (K-4.8).
    expect(parseDatabaseInstant(rows[0]?.at ?? '')).toBeTypeOf('bigint');
  });

  it('run transactions at READ COMMITTED', async () => {
    const level = await withTransaction(pool, async (tx) => {
      const { rows } = await tx.query<{ transaction_isolation: string }>('SHOW transaction_isolation');
      return rows[0]?.transaction_isolation;
    });
    expect(level).toBe('read committed');
  });

  it('retry a transaction PostgreSQL aborts with 40P01, then commit', async () => {
    let attempts = 0;
    const result = await withTransaction(pool, async (tx) => {
      attempts += 1;
      await tx.query('CREATE TABLE IF NOT EXISTS retry_probe_rows (n int)');
      await tx.query('INSERT INTO retry_probe_rows VALUES ($1)', [attempts]);
      if (attempts < 3) {
        await tx.query(`DO $$ BEGIN RAISE EXCEPTION 'simulated' USING ERRCODE = '40P01'; END $$`);
      }
      return attempts;
    });
    expect(result).toBe(3);
    const { rows } = await pool.query<{ n: number }>('SELECT n FROM retry_probe_rows');
    expect(rows).toEqual([{ n: 3 }]); // the failed attempts were rolled back
  });

  it('give up with the error after three retries of 40001', async () => {
    let attempts = 0;
    await expect(
      withTransaction(pool, async (tx) => {
        attempts += 1;
        await tx.query(`DO $$ BEGIN RAISE EXCEPTION 'simulated' USING ERRCODE = '40001'; END $$`);
      }),
    ).rejects.toMatchObject({ code: '40001' });
    expect(attempts).toBe(4);
  });
});
