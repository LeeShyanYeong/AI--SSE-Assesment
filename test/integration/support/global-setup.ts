import path from 'node:path';
import type { TestProject } from 'vitest/node';
import { startEmbeddedDb } from '../../../scripts/lib/embedded-db.mjs';
import { freePort } from '../../../scripts/lib/ports.mjs';

declare module 'vitest' {
  export interface ProvidedContext {
    dbPort: number;
  }
}

/** One embedded PostgreSQL for the whole run, on a free port, never the local-mode port. */
export default async function setup(project: TestProject): Promise<() => Promise<void>> {
  const port = Number(await freePort());
  const db = await startEmbeddedDb({
    dataDir: path.resolve('.local', 'pgdata-integration'),
    port,
    postgresFlags: ['-c', 'fsync=off'],
  });
  project.provide('dbPort', port);
  return async () => {
    await db.stop();
  };
}
