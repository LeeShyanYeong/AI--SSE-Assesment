#!/usr/bin/env node
// `npm run start:local` (blueprint §9.2 L2): build, start embedded PostgreSQL
// on a fresh data directory and the app, print that it is ready once
// GET /health is 200, stay in the foreground, and stop both on Ctrl+C (or on
// `npm run stop:local` from another terminal).
import { startLocalStack } from './lib/local-stack.mjs';

let stack;
let stopping = false;

async function shutdown(reason, exitCode) {
  if (stopping) {
    return;
  }
  stopping = true;
  console.log(`\nStopping (${reason}) ...`);
  try {
    await stack?.stop();
    console.log('Stopped the app and embedded PostgreSQL.');
  } catch (error) {
    console.error(`Stop failed: ${error instanceof Error ? error.message : String(error)}`);
    exitCode = 1;
  }
  process.exit(exitCode);
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) {
  process.on(signal, () => void shutdown(signal, 0));
}

try {
  stack = await startLocalStack();
} catch (error) {
  console.error(`start:local failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

stack.app.on('exit', (code) => {
  if (!stopping) {
    console.error(`The app exited unexpectedly (exit code ${code}).`);
    void shutdown('app exited', 1);
  }
});

const stopPoll = setInterval(() => {
  if (stack.stopRequested()) {
    clearInterval(stopPoll);
    void shutdown('stop:local requested', 0);
  }
}, 500);

console.log('');
console.log(`Ready: the app answers GET ${stack.baseUrl}/health with 200.`);
console.log(`  App:        ${stack.baseUrl} (APP_PROFILE=${stack.settings.APP_PROFILE})`);
console.log(`  PostgreSQL: embedded, port ${stack.settings.dbPort}`);
console.log('Press Ctrl+C to stop both (or run "npm run stop:local" in another terminal).');
