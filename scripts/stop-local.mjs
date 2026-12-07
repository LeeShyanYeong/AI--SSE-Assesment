#!/usr/bin/env node
// `npm run stop:local`: asks a running `npm run start:local` to stop the app
// and embedded PostgreSQL, as Ctrl+C in its terminal would. If that launcher is
// gone, it stops the processes it recorded itself. It touches no other process.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { rm, writeFile } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { STATE_FILE, STOP_REQUEST_FILE } from './lib/local-stack.mjs';

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return false;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function kill(pid) {
  if (!alive(pid)) {
    return;
  }
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(pid), '/t', '/f'], { stdio: 'ignore' });
  } else {
    process.kill(pid, 'SIGTERM');
  }
}

if (!existsSync(STATE_FILE)) {
  console.log('No local stack is recorded as running (.local/local-stack.json is absent).');
  process.exit(0);
}
const state = JSON.parse(readFileSync(STATE_FILE, 'utf8'));

if (alive(state.launcherPid)) {
  await writeFile(STOP_REQUEST_FILE, String(process.pid));
  for (let waited = 0; waited < 30_000 && alive(state.launcherPid); waited += 250) {
    await delay(250);
  }
}
if (alive(state.launcherPid) || alive(state.appPid) || alive(state.dbPid)) {
  console.log('The launcher did not stop in time; stopping the recorded processes directly.');
  kill(state.appPid);
  kill(state.dbPid);
  kill(state.launcherPid);
}
await rm(STATE_FILE, { force: true });
await rm(STOP_REQUEST_FILE, { force: true });
console.log('Local stack stopped.');
