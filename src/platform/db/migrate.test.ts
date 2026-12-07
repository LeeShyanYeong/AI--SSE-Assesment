import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { MIGRATIONS_DIR, SEED_MIGRATION, readSeedSql, upSection } from './migrate.js';

describe('migration files', () => {
  it('lives in db/migrations at the repository root', () => {
    expect(path.basename(MIGRATIONS_DIR)).toBe('migrations');
    expect(path.basename(path.dirname(MIGRATIONS_DIR))).toBe('db');
    expect(existsSync(SEED_MIGRATION)).toBe(true);
  });

  it('seeds Tenant A with plant P-A and Tenant B with plant P-B', async () => {
    const sql = await readSeedSql();
    expect(sql).toContain("('tenant-a', 'Tenant A')");
    expect(sql).toContain("('tenant-b', 'Tenant B')");
    expect(sql).toContain("('tenant-a', 'P-A', 'Plant A')");
    expect(sql).toContain("('tenant-b', 'P-B', 'Plant B')");
    expect(sql).not.toMatch(/DELETE/i);
  });
});

describe('upSection', () => {
  it('takes the text between the Up and Down markers', () => {
    expect(upSection('-- Up Migration\nA;\n-- Down Migration\nB;\n')).toBe('-- Up Migration\nA;\n');
  });

  it('takes everything after the Up marker when there is no Down marker', () => {
    expect(upSection('-- Up Migration\nA;\n')).toBe('-- Up Migration\nA;\n');
  });

  it('takes the whole text when there are no markers', () => {
    expect(upSection('A;')).toBe('A;');
  });
});
