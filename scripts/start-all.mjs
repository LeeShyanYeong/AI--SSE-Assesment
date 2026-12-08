#!/usr/bin/env node
// `npm run start:all`: everything `npm run start:local` starts (blueprint §9.2
// L2), plus the web UI of ui/README.md on UI_PORT (default 8081), pointed at
// that app. A convenience for demos and manual use. It is not one of the
// commands of blueprint §9.2, and it leaves `start:local` unchanged. It stays
// in the foreground and stops everything on Ctrl+C (or on `npm run stop:local`
// from another terminal).
import { spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { LOCAL_DIR, startLocalStack } from './lib/local-stack.mjs';
import { assertPortsFree } from './lib/ports.mjs';
import { ROOT } from './lib/run.mjs';

const UI_LOG = path.join(LOCAL_DIR, 'ui.log');
const UI_READY_TIMEOUT_MS = 15_000;

function uiPortFrom(env) {
  const text = env.UI_PORT !== undefined && env.UI_PORT !== '' ? env.UI_PORT : '8081';
  const port = Number(text);
  if (!/^\d{1,5}$/.test(text) || port < 1 || port > 65535) {
    throw new Error(`UI_PORT is not a port number: ${text}`);
  }
  return port;
}

function exited(child) {
  return child.exitCode !== null || child.signalCode !== null;
}

async function uiAnswers(url) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
    return response.status === 200;
  } catch {
    return false;
  }
}

let stack;
let ui;
let stopping = false;

async function shutdown(reason, exitCode) {
  if (stopping) {
    return;
  }
  stopping = true;
  console.log(`\nStopping (${reason}) ...`);
  try {
    if (ui !== undefined && !exited(ui)) {
      const gone = new Promise((resolve) => ui.once('exit', resolve));
      ui.kill();
      await Promise.race([gone, delay(5_000)]);
    }
    await stack?.stop();
    console.log('Stopped the UI, the app and embedded PostgreSQL.');
  } catch (error) {
    console.error(`Stop failed: ${error instanceof Error ? error.message : String(error)}`);
    exitCode = 1;
  }
  process.exit(exitCode);
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) {
  process.on(signal, () => void shutdown(signal, 0));
}

let uiPort;
try {
  uiPort = uiPortFrom(process.env);
  // Checked before the stack starts, so a taken UI port costs no start-up.
  await assertPortsFree([{ name: 'UI_PORT', port: uiPort }]);
  stack = await startLocalStack();
} catch (error) {
  console.error(`start:all failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

stack.app.on('exit', (code) => {
  if (!stopping) {
    console.error(`The app exited unexpectedly (exit code ${code}).`);
    void shutdown('app exited', 1);
  }
});

// The UI server gets the app's address and the tokens the app was started with.
const { settings } = stack;
console.log(`Starting the web UI on http://localhost:${uiPort} (log: ${path.relative(ROOT, UI_LOG)}) ...`);
const uiLog = createWriteStream(UI_LOG, { flags: 'w' });
ui = spawn(process.execPath, [path.join(ROOT, 'ui', 'serve.mjs')], {
  cwd: ROOT,
  env: {
    ...process.env,
    UI_PORT: String(uiPort),
    APP_BASE_URL: stack.baseUrl,
    TENANT_A_TOKEN: settings.TENANT_A_TOKEN,
    TENANT_B_TOKEN: settings.TENANT_B_TOKEN,
    GATEWAY_TOKEN: settings.GATEWAY_TOKEN,
  },
  // The IPC channel lets the UI server stop itself if this launcher is killed.
  stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
});
ui.stdout.pipe(uiLog, { end: false });
ui.stderr.pipe(uiLog, { end: false });
ui.on('exit', (code) => {
  if (!stopping) {
    console.error(`The UI server exited unexpectedly (exit code ${code}); see ${UI_LOG}.`);
    void shutdown('UI server exited', 1);
  }
});

const uiReadyBy = Date.now() + UI_READY_TIMEOUT_MS;
while (!(await uiAnswers(`http://127.0.0.1:${uiPort}/`))) {
  if (Date.now() > uiReadyBy) {
    console.error(`The UI server did not answer within ${UI_READY_TIMEOUT_MS / 1000} s; see ${UI_LOG}.`);
    await shutdown('UI server not ready', 1);
  }
  await delay(250);
}

const stopPoll = setInterval(() => {
  if (stack.stopRequested()) {
    clearInterval(stopPoll);
    void shutdown('stop:local requested', 0);
  }
}, 500);

console.log('');
console.log(`Ready: the app answers GET ${stack.baseUrl}/health with 200, and the UI is up.`);
console.log(`  Web UI:     http://localhost:${uiPort}`);
console.log(`  App:        ${stack.baseUrl} (APP_PROFILE=${settings.APP_PROFILE})`);
console.log(`  PostgreSQL: embedded, port ${settings.dbPort}`);
console.log('Press Ctrl+C to stop all three (or run "npm run stop:local" in another terminal).');
