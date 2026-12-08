#!/usr/bin/env node
// `npm run acceptance [-- fixture | performance | <feature paths>]`: gate
// stage 5 in Compose mode (docs/agents/gate.md). Deploys with `docker compose up --build
// --wait` (blueprint §9.2 command 1), runs the acceptance service (commands 2
// to 4) and tears down with `docker compose down --volumes` (command 5), so
// every gate run starts from a fresh database. Pass --keep to leave the
// project running for inspection.
import { spawnSync } from 'node:child_process';
import { ROOT } from './lib/run.mjs';

const keep = process.argv.includes('--keep');
const args = process.argv.slice(2).filter((arg) => arg !== '--keep');

function docker(dockerArgs) {
  console.log(`> docker ${dockerArgs.join(' ')}`);
  const result = spawnSync('docker', dockerArgs, { cwd: ROOT, stdio: 'inherit' });
  if (result.error !== undefined) {
    console.error(`Could not run docker: ${result.error.message}`);
    return 1;
  }
  return result.status ?? 1;
}

let exitCode = docker(['compose', 'up', '--build', '--wait']);
if (exitCode === 0) {
  exitCode = docker(['compose', 'run', '--rm', 'acceptance', ...args]);
}
if (!keep) {
  const down = docker(['compose', 'down', '--volumes']);
  exitCode = exitCode === 0 ? down : exitCode;
}
console.log(exitCode === 0 ? 'acceptance (Compose mode) passed.' : `acceptance (Compose mode) FAILED (exit code ${exitCode}).`);
process.exit(exitCode);
