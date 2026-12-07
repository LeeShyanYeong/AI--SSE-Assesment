#!/usr/bin/env node
// Telemetry simulator: plays the telemetry gateway against a running app and
// posts synthetic inverter readings over HTTP. Standalone: it shares no code
// with the app or the acceptance runner. See simulator/README.md.
import { setTimeout as sleep } from 'node:timers/promises';
import { USAGE, UsageError, parseOptions } from './lib/options.mjs';
import { FatalError, runSimulation } from './lib/simulation.mjs';

let options;
try {
  options = parseOptions(process.argv.slice(2), process.env, -new Date().getTimezoneOffset());
} catch (error) {
  if (error instanceof UsageError) {
    console.error(`${error.message}\n\n${USAGE}`);
    process.exit(2);
  }
  throw error;
}
if (options.help) {
  console.log(USAGE);
  process.exit(0);
}

// Ctrl+C stops after the current round and sends any held-back reading;
// a second Ctrl+C stops at once.
const controller = new AbortController();
for (const signalName of ['SIGINT', 'SIGTERM']) {
  process.on(signalName, () => {
    if (controller.signal.aborted) {
      process.exit(130);
    }
    console.log('\nStopping: finishing the current round (Ctrl+C again to stop at once).');
    controller.abort();
  });
}

try {
  const summary = await runSimulation(options, {
    fetch: globalThis.fetch,
    now: () => Date.now(),
    sleep: (ms, signal) => sleep(ms, undefined, { signal }),
    log: (line) => console.log(line),
    signal: controller.signal,
  });
  process.exitCode = summary.problems > 0 ? 1 : 0;
} catch (error) {
  if (error instanceof FatalError) {
    console.error(`Simulator stopped: ${error.message}`);
    process.exitCode = 1;
  } else {
    throw error;
  }
}
