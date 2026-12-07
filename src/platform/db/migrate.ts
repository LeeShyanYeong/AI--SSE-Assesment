import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { runner } from 'node-pg-migrate';
import { connectionConfig } from './pool.js';

/** db/migrations at the repository root, from src/platform/db or dist/platform/db. */
export const MIGRATIONS_DIR = fileURLToPath(new URL('../../../db/migrations', import.meta.url));

/** The migration that seeds tenants and plants; POST /_test/reset runs it again. */
export const SEED_MIGRATION = path.join(MIGRATIONS_DIR, '1765000000002_seed.sql');

export const MIGRATIONS_TABLE = 'pgmigrations';

export interface MigrationLog {
  info(message: string): void;
  warn(message: string): void;
  error(message: string): void;
}

/**
 * Applies every pending migration in one transaction (blueprint §5.6
 * contract 3). Concurrent starts wait for each other on node-pg-migrate's
 * advisory lock.
 */
export async function migrate(databaseUrl: string, log: MigrationLog): Promise<string[]> {
  const applied = await runner({
    databaseUrl: connectionConfig(databaseUrl),
    dir: MIGRATIONS_DIR,
    direction: 'up',
    migrationsTable: MIGRATIONS_TABLE,
    count: Number.POSITIVE_INFINITY,
    checkOrder: true,
    singleTransaction: true,
    advisoryLockMode: 'wait',
    logger: {
      info: (message) => log.info(message),
      warn: (message) => log.warn(message),
      error: (message) => log.error(message),
      debug: () => undefined,
    },
  });
  return applied.map((migration) => migration.name);
}

/** The "Up" section of an SQL migration in node-pg-migrate's format. */
export function upSection(sql: string): string {
  const start = sql.search(/^\s*--[\s-]*up\s+migration/im);
  const end = sql.search(/^\s*--[\s-]*down\s+migration/im);
  return sql.slice(Math.max(start, 0), end > start ? end : undefined);
}

/** The SQL that seeds tenants and plants. */
export async function readSeedSql(): Promise<string> {
  return upSection(await readFile(SEED_MIGRATION, 'utf8'));
}
