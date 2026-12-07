#!/usr/bin/env node
// Gate stage 1 (`npm run build`): ESLint, tsc, the architecture test
// (dependency-cruiser and the SQL ownership check), then compile the app.
// Stops at the first failure.
import { runNpmScript } from './lib/run.mjs';

const steps = [
  ['lint', 'ESLint'],
  ['typecheck', 'tsc --noEmit'],
  ['arch', 'architecture test'],
  ['compile', 'compile the app'],
];

for (const [script, label] of steps) {
  console.log(`\n=== build: ${label} (npm run ${script}) ===`);
  const status = runNpmScript(script);
  if (status !== 0) {
    console.error(`\nbuild failed at: ${label} (exit code ${status})`);
    process.exit(status);
  }
}
console.log('\nbuild passed: lint, types, architecture and compile are clean.');
