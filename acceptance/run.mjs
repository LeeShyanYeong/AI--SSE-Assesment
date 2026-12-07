#!/usr/bin/env node
// The acceptance runner (blueprint §9, ADR-009). One argument:
//   (nothing)      every scenario except @performance
//   fixture        @fixture
//   performance    @performance
//   <paths>        the named feature files (relative to acceptance/ or to the current directory)
// Scenarios run one at a time in file order against APP_BASE_URL, over HTTP
// only. The pretty formatter prints each step with pass or fail; HTML and JSON
// reports go to acceptance/reports/. Exits non-zero when any step fails or is
// undefined or pending.
import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfiguration, runCucumber } from '@cucumber/cucumber/api';
import { selectScenarios } from './support/lib/args.mjs';
import { appBaseUrl } from './support/lib/settings.mjs';

const acceptanceDir = path.dirname(fileURLToPath(import.meta.url));
const invocationDir = process.env.INIT_CWD ?? process.cwd();

let selection;
try {
  selection = selectScenarios(process.argv.slice(2), { acceptanceDir, invocationDir, exists: existsSync });
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(2);
}

mkdirSync(path.join(acceptanceDir, 'reports'), { recursive: true });
console.log(`Acceptance runner: ${selection.label}, against ${appBaseUrl()}`);

const environment = { cwd: acceptanceDir, stdout: process.stdout, stderr: process.stderr, env: process.env };
const { runConfiguration } = await loadConfiguration(
  {
    file: false,
    provided: {
      paths: selection.paths,
      tags: selection.tags,
      import: ['support/*.mjs', 'steps/*.mjs'],
      format: ['pretty', 'html:reports/cucumber-report.html', 'json:reports/cucumber-report.json'],
      strict: true,
      order: 'defined',
      parallel: 0,
      retry: 0,
      failFast: false,
      dryRun: false,
    },
  },
  environment,
);
const { success } = await runCucumber(runConfiguration, environment);
console.log(`Reports: ${path.join(acceptanceDir, 'reports', 'cucumber-report.html')} and cucumber-report.json`);
process.exitCode = success ? 0 : 1;
