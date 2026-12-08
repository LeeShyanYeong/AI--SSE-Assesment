// Local mode (docs/agents/run-modes.md, blueprint §9.2): embedded PostgreSQL on LOCAL_DB_PORT
// and the app as a Node process on PORT with APP_PROFILE=test. Used by
// `npm run start:local` and, later, `npm run acceptance:local`.
import { spawn } from 'node:child_process';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startEmbeddedDb } from './embedded-db.mjs';
import { assertPortsFree } from './ports.mjs';
import { ROOT, runNpmScript } from './run.mjs';

export const LOCAL_DIR = path.join(ROOT, '.local');
export const DATA_DIR = path.join(LOCAL_DIR, 'pgdata');
export const STATE_FILE = path.join(LOCAL_DIR, 'local-stack.json');
export const STOP_REQUEST_FILE = path.join(LOCAL_DIR, 'stop-request');
export const APP_LOG = path.join(LOCAL_DIR, 'app.log');
export const DB_LOG = path.join(LOCAL_DIR, 'postgres.log');

/** Local defaults of blueprint §9.3. A value set in the environment wins. */
export const LOCAL_DEFAULTS = {
  APP_PROFILE: 'test',
  PORT: '8080',
  LOCAL_DB_PORT: '54329',
  HOST: 'localhost',
  TENANT_A_TOKEN: 'tenant-a-token',
  TENANT_B_TOKEN: 'tenant-b-token',
  GATEWAY_TOKEN: 'telemetry-gateway-token',
  FRESHNESS_WINDOW: 'PT5M',
  MAX_FUTURE_SKEW: 'PT30S',
};

export function localSettings(env = process.env) {
  const value = (name) => (env[name] !== undefined && env[name] !== '' ? env[name] : LOCAL_DEFAULTS[name]);
  const settings = Object.fromEntries(Object.keys(LOCAL_DEFAULTS).map((name) => [name, value(name)]));
  return { ...settings, port: Number(settings.PORT), dbPort: Number(settings.LOCAL_DB_PORT) };
}

export async function healthStatus(baseUrl) {
  try {
    const response = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(2_000) });
    return response.status;
  } catch {
    return undefined;
  }
}

function waitForExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve(true);
  }
  return Promise.race([
    new Promise((resolve) => child.once('exit', () => resolve(true))),
    delay(timeoutMs).then(() => false),
  ]);
}

/**
 * Builds the app, starts a fresh embedded PostgreSQL and the app, and resolves
 * once GET /health is 200. Fails at once, naming the port, when PORT or
 * LOCAL_DB_PORT is taken.
 */
export async function startLocalStack({ log = console.log, readyTimeoutMs = 120_000 } = {}) {
  const settings = localSettings();
  await assertPortsFree([
    { name: 'PORT', port: settings.port },
    { name: 'LOCAL_DB_PORT', port: settings.dbPort },
  ]);
  await mkdir(LOCAL_DIR, { recursive: true });
  await rm(STOP_REQUEST_FILE, { force: true });

  log('Building the app (npm run compile) ...');
  if (runNpmScript('compile') !== 0) {
    throw new Error('The app did not compile.');
  }

  log(`Starting embedded PostgreSQL on port ${settings.dbPort} (fresh data directory ${path.relative(ROOT, DATA_DIR)}) ...`);
  const dbLog = createWriteStream(DB_LOG, { flags: 'w' });
  const db = await startEmbeddedDb({
    dataDir: DATA_DIR,
    port: settings.dbPort,
    log: (line) => dbLog.write(`${line}\n`),
  });

  const baseUrl = `http://localhost:${settings.port}`;
  const appLog = createWriteStream(APP_LOG, { flags: 'w' });
  log(`Starting the app on ${baseUrl} with APP_PROFILE=${settings.APP_PROFILE} (log: ${path.relative(ROOT, APP_LOG)}) ...`);
  const env = { ...process.env };
  for (const name of Object.keys(LOCAL_DEFAULTS)) {
    env[name] = settings[name];
  }
  env.DATABASE_URL = db.databaseUrl; // local mode always uses its embedded PostgreSQL
  const app = spawn(process.execPath, [path.join(ROOT, 'dist', 'main.js')], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  app.stdout.pipe(appLog, { end: false });
  app.stderr.pipe(appLog, { end: false });

  let stopped = false;
  const stop = async () => {
    if (stopped) {
      return;
    }
    stopped = true;
    if (app.exitCode === null && app.signalCode === null) {
      if (app.connected) {
        app.disconnect(); // the app stops itself when its launcher goes away
      }
      if (!(await waitForExit(app, 10_000))) {
        app.kill();
        await waitForExit(app, 5_000);
      }
    }
    await db.stop();
    await rm(STATE_FILE, { force: true });
    await rm(STOP_REQUEST_FILE, { force: true });
    appLog.end();
    dbLog.end();
  };

  try {
    const deadline = Date.now() + readyTimeoutMs;
    for (;;) {
      if (app.exitCode !== null || app.signalCode !== null) {
        throw new Error(`The app exited before it was ready (exit code ${app.exitCode}); see ${APP_LOG}.`);
      }
      if ((await healthStatus(baseUrl)) === 200) {
        break;
      }
      if (Date.now() > deadline) {
        throw new Error(`GET ${baseUrl}/health was not 200 within ${readyTimeoutMs / 1000} s; see ${APP_LOG}.`);
      }
      await delay(250);
    }
    await writeFile(
      STATE_FILE,
      JSON.stringify(
        { launcherPid: process.pid, appPid: app.pid, dbPid: await db.pid(), port: settings.port, dbPort: settings.dbPort },
        null,
        2,
      ),
    );
  } catch (error) {
    await stop();
    throw error;
  }

  return { app, db, baseUrl, settings, stop, stopRequested: () => existsSync(STOP_REQUEST_FILE) };
}
