#!/usr/bin/env node
// `npm run acceptance:local [-- fixture | performance | <feature paths>]`
// (docs/agents/run-modes.md, blueprint §9.2 L3 to L5, §9.5 contract 8).
//
// When an app already answers GET /health with 200 at APP_BASE_URL (default
// http://localhost:8080), it attaches: runs the Cucumber suite against that app
// and leaves it running. Otherwise it starts embedded PostgreSQL and the app as
// `npm run start:local` does, waits for GET /health to be 200, runs the suite
// and stops both. Exits non-zero on any failure.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { healthStatus, localSettings, startLocalStack } from './lib/local-stack.mjs';
import { ROOT } from './lib/run.mjs';

const ACCEPTANCE_DIR = path.join(ROOT, 'acceptance');
const args = process.argv.slice(2);
const settings = localSettings();
const configuredUrl = process.env.APP_BASE_URL !== undefined && process.env.APP_BASE_URL !== '' ? process.env.APP_BASE_URL : undefined;
const baseUrl = configuredUrl ?? `http://localhost:${settings.port}`;

let suite;
let stack;
let stopping = false;

function runSuite(url) {
  return new Promise((resolve) => {
    suite = spawn(process.execPath, [path.join(ACCEPTANCE_DIR, 'run.mjs'), ...args], {
      cwd: ACCEPTANCE_DIR,
      env: { ...process.env, APP_BASE_URL: url, INIT_CWD: process.env.INIT_CWD ?? process.cwd() },
      stdio: 'inherit',
    });
    suite.once('error', (error) => {
      console.error(`Could not start the acceptance runner: ${error.message}`);
      resolve(1);
    });
    suite.once('exit', (code, signal) => resolve(code ?? (signal !== null ? 1 : 0)));
  });
}

async function stopStack() {
  if (stack === undefined) {
    return;
  }
  const running = stack;
  stack = undefined;
  console.log('Stopping the app and embedded PostgreSQL started by acceptance:local ...');
  await running.stop();
  console.log('Stopped.');
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) {
  process.on(signal, () => {
    if (stopping) {
      return;
    }
    stopping = true;
    suite?.kill();
    void stopStack().finally(() => process.exit(1));
  });
}

let exitCode;
if ((await healthStatus(baseUrl)) === 200) {
  console.log(`An app answers GET ${baseUrl}/health with 200: attaching to it. It stays running after the suite.`);
  exitCode = await runSuite(baseUrl);
} else {
  if (configuredUrl !== undefined) {
    console.log(`No app answers GET ${configuredUrl}/health with 200; starting a local one instead.`);
  } else {
    console.log(`No app answers GET ${baseUrl}/health with 200: starting embedded PostgreSQL and the app for this run.`);
  }
  try {
    stack = await startLocalStack();
    console.log(`Ready: the app answers GET ${stack.baseUrl}/health with 200.`);
    exitCode = await runSuite(stack.baseUrl);
  } catch (error) {
    console.error(`acceptance:local failed: ${error instanceof Error ? error.message : String(error)}`);
    exitCode = 1;
  } finally {
    try {
      await stopStack();
    } catch (error) {
      console.error(`Stop failed: ${error instanceof Error ? error.message : String(error)}`);
      exitCode = 1;
    }
  }
}
console.log(exitCode === 0 ? 'acceptance:local passed.' : `acceptance:local FAILED (exit code ${exitCode}).`);
process.exit(exitCode);
