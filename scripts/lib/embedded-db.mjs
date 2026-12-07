// Embedded PostgreSQL (the embedded-postgres package, PostgreSQL 16) for local
// mode and the integration tests. Every start uses a fresh data directory.
import { mkdir, readFile, rm } from 'node:fs/promises';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';

export const DB_USER = 'postgres';
export const DB_PASSWORD = 'postgres';
export const DB_NAME = 'inverter_monitoring';

export function databaseUrl(port, database = DB_NAME) {
  return `postgres://${DB_USER}:${DB_PASSWORD}@localhost:${port}/${database}`;
}

/**
 * Deletes `dataDir`, initialises a new cluster there, starts it on `port` and
 * creates the app database. Returns the URLs and a stop function.
 *
 * @param {{ dataDir: string, port: number, log?: (line: string) => void, postgresFlags?: string[] }} options
 */
export async function startEmbeddedDb({ dataDir, port, log = () => undefined, postgresFlags = [] }) {
  await rm(dataDir, { recursive: true, force: true });
  await mkdir(path.dirname(dataDir), { recursive: true });
  const cluster = new EmbeddedPostgres({
    databaseDir: dataDir,
    port,
    user: DB_USER,
    password: DB_PASSWORD,
    persistent: true,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    postgresFlags: ['-c', 'listen_addresses=localhost', ...postgresFlags],
    onLog: (message) => log(String(message).trimEnd()),
    onError: (message) => log(`[error] ${message instanceof Error ? message.message : String(message)}`),
  });
  await cluster.initialise();
  await cluster.start();
  let stopped = false;
  const stop = async () => {
    if (stopped) {
      return;
    }
    stopped = true;
    await cluster.stop();
  };
  try {
    await cluster.createDatabase(DB_NAME);
  } catch (error) {
    await stop();
    throw error;
  }
  return {
    cluster,
    port,
    databaseUrl: databaseUrl(port),
    adminUrl: databaseUrl(port, 'postgres'),
    /** PID of the postmaster, from its pid file. */
    pid: async () => Number((await readFile(path.join(dataDir, 'postmaster.pid'), 'utf8')).split('\n')[0]),
    stop,
  };
}
