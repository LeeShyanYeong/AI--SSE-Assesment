import { describe, expect, it } from 'vitest';
import { TABLE_OWNERS, violationsIn, writtenTables } from './sql-ownership.mjs';

describe('writtenTables', () => {
  it('finds INSERT, UPDATE, DELETE, TRUNCATE and MERGE targets', () => {
    const sql = `
      INSERT INTO telemetry_readings (a) VALUES (1);
      UPDATE telemetry_source_assignments SET valid_to = $1;
      DELETE FROM inverter_assets WHERE id = 1;
      TRUNCATE plants;
      MERGE INTO tenants t USING x ON true;`;
    expect(writtenTables(sql)).toEqual([
      'telemetry_readings',
      'telemetry_source_assignments',
      'inverter_assets',
      'plants',
      'tenants',
    ]);
  });

  it('ignores lock clauses and ON CONFLICT DO UPDATE', () => {
    const sql = `
      SELECT id FROM inverter_assets WHERE id = 1 FOR NO KEY UPDATE;
      SELECT id FROM telemetry_source_assignments FOR UPDATE OF telemetry_source_assignments;
      INSERT INTO telemetry_readings (a) VALUES (1) ON CONFLICT DO UPDATE SET a = 1;`;
    expect(writtenTables(sql)).toEqual(['telemetry_readings']);
  });

  it('reads schema-qualified, quoted and lower-case statements', () => {
    expect(writtenTables('insert into public."plants" values (1)')).toEqual(['plants']);
    expect(writtenTables('update only inverter_assets set x = 1')).toEqual(['inverter_assets']);
  });

  it('ignores tables that are not in the schema', () => {
    expect(writtenTables('INSERT INTO pgmigrations VALUES (1)')).toEqual([]);
  });
});

describe('violationsIn', () => {
  it('allows a module to write the tables it owns', () => {
    expect(
      violationsIn('src/modules/assets/repository.ts', 'assets', 'UPDATE telemetry_source_assignments SET x = 1'),
    ).toEqual([]);
    expect(TABLE_OWNERS.monitoring).toEqual([]);
  });

  it('reports a module that writes another module\'s table', () => {
    expect(
      violationsIn('src/modules/ingestion/repository.ts', 'ingestion', 'INSERT INTO inverter_assets VALUES (1)'),
    ).toEqual([
      'src/modules/ingestion/repository.ts: module "ingestion" writes "inverter_assets", which it does not own (blueprint §4.3).',
    ]);
  });

  it('reports any write from monitoring, which owns nothing', () => {
    expect(violationsIn('m.ts', 'monitoring', 'DELETE FROM telemetry_readings')).toHaveLength(1);
  });

  it('reports a module missing from the ownership list', () => {
    expect(violationsIn('x.ts', 'billing', 'SELECT 1')).toEqual([
      'x.ts: module "billing" is not in the table-ownership list of blueprint §4.3.',
    ]);
  });

  it('reports FOR UPDATE anywhere, with its line', () => {
    expect(violationsIn('src/api/x.ts', undefined, 'SELECT 1\nFROM t FOR UPDATE')).toEqual([
      'src/api/x.ts:2 locks rows FOR UPDATE; use FOR SHARE or FOR NO KEY UPDATE (blueprint §5.5).',
    ]);
  });

  it('allows FOR SHARE and FOR NO KEY UPDATE', () => {
    expect(violationsIn('a.ts', 'assets', 'SELECT 1 FOR NO KEY UPDATE; SELECT 2 FOR SHARE;')).toEqual([]);
  });

  it('lets code outside the modules write any table', () => {
    expect(violationsIn('src/testsupport/index.ts', undefined, 'TRUNCATE tenants')).toEqual([]);
  });
});
