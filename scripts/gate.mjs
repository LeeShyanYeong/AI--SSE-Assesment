#!/usr/bin/env node
// `npm run gate` (AGENTS.md "Quality gate"): five stages in order, stopping at
// the first failure. Stage 5 uses Compose mode when `docker` is on the PATH and
// local mode otherwise; `npm run gate -- --local` forces local mode.
import { healthStatus, localSettings } from './lib/local-stack.mjs';
import { commandAvailable, runNpmScript } from './lib/run.mjs';

const forceLocal = process.argv.includes('--local');
const dockerFound = commandAvailable('docker');
const mode = forceLocal || !dockerFound ? 'local' : 'compose';
const why = forceLocal ? 'forced with --local' : dockerFound ? 'docker found on the PATH' : 'docker not found on the PATH';
console.log(`Quality gate. Stage 5 mode: ${mode} (${why}).`);

async function acceptanceStage() {
  const integration = runNpmScript('test:integration');
  if (integration !== 0) {
    return integration;
  }
  if (mode === 'compose') {
    return runNpmScript('acceptance');
  }
  // In local mode the gate never attaches: it must test the code in this working tree.
  const baseUrl = process.env.APP_BASE_URL ?? `http://localhost:${localSettings().port}`;
  if ((await healthStatus(baseUrl)) !== undefined) {
    console.error(
      `An app already answers at ${baseUrl}. The gate does not attach to a running app; stop it (npm run stop:local) and run the gate again.`,
    );
    return 1;
  }
  return runNpmScript('acceptance:local');
}

const stages = [
  ['1', 'Build', () => runNpmScript('build')],
  ['2', 'Unit test', () => runNpmScript('test:unit')],
  ['3', 'Coverage of critical code', () => runNpmScript('coverage')],
  ['4', 'Mutation testing', () => runNpmScript('mutation')],
  ['5', `Acceptance testing (${mode} mode)`, acceptanceStage],
];

for (const [number, name, run] of stages) {
  console.log(`\n======== Stage ${number}: ${name} ========`);
  const status = await run();
  if (status !== 0) {
    console.error(`\nGATE FAILED at stage ${number} (${name}), exit code ${status}. Stage 5 mode: ${mode}.`);
    process.exit(status);
  }
  console.log(`Stage ${number} passed.`);
}
console.log(`\nGATE PASSED: all five stages are green. Stage 5 mode: ${mode}.`);
