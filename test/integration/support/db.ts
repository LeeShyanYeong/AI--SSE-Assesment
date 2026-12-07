import pg from 'pg';
import { inject } from 'vitest';
import { databaseUrl } from '../../../scripts/lib/embedded-db.mjs';
import type { AppConfig } from '../../../src/config.js';

/** Creates an empty database for one test file and returns its URL. */
export async function createDatabase(name: string): Promise<string> {
  const port = inject('dbPort');
  const admin = new pg.Client({ connectionString: databaseUrl(port, 'postgres') });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${name}`);
  } finally {
    await admin.end();
  }
  return databaseUrl(port, name);
}

export function testConfig(databaseUrlValue: string, profile: string): AppConfig {
  return {
    profile,
    host: '127.0.0.1',
    port: 0,
    databaseUrl: databaseUrlValue,
    tokens: {
      tenantAToken: 'tenant-a-token',
      tenantBToken: 'tenant-b-token',
      gatewayToken: 'telemetry-gateway-token',
    },
    freshnessWindow: 300_000_000n,
    maxFutureSkew: 30_000_000n,
    logLevel: 'silent',
  };
}
