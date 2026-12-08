// The Dev CI workflow cannot run on the build machine, so it is checked here
// by parsing it: it must run the commands that README.md and package.json
// name, so a renamed script or a changed submission command fails this test
// before it fails on GitHub.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { ROOT } from './lib/run.mjs';

const read = (...parts) => readFileSync(path.join(ROOT, ...parts), 'utf8');
const workflow = parse(read('.github', 'workflows', 'dev-ci.yml'));
const readme = read('README.md');
const scriptsOf = (...parts) => JSON.parse(read(...parts, 'package.json')).scripts;

const jobs = Object.values(workflow.jobs);
const steps = jobs.flatMap((job) => job.steps);
const runsOf = (job) => job.steps.filter((step) => step.run !== undefined).map((step) => step.run.trim());

/** The command of row `number` in README's Compose-mode table (blueprint §9.2). */
function composeCommand(number) {
  const row = new RegExp(`^\\| ${number} \\| [^|]+ \\| \`(docker compose [^\`]+)\` \\|$`, 'm').exec(readme);
  if (row === null) {
    throw new Error(`README.md has no Compose-mode command ${number}.`);
  }
  return row[1];
}

describe('Dev CI workflow (.github/workflows/dev-ci.yml)', () => {
  it('runs on a push to main, on every pull request and by hand', () => {
    expect(Object.keys(workflow.on).sort()).toEqual(['pull_request', 'push', 'workflow_dispatch']);
    expect(workflow.on.push).toEqual({ branches: ['main'] });
  });

  it('has read-only access to the repository and leaves no credentials in the checkout', () => {
    expect(workflow.permissions).toEqual({ contents: 'read' });
    for (const job of jobs) {
      expect(job.permissions).toBeUndefined();
      const checkouts = job.steps.filter((step) => step.uses?.startsWith('actions/checkout@'));
      expect(checkouts).toHaveLength(1);
      expect(checkouts[0].with).toEqual({ 'persist-credentials': false });
    }
  });

  it('pins every action to a full commit hash', () => {
    const used = steps.filter((step) => step.uses !== undefined).map((step) => step.uses);
    expect(used.length).toBeGreaterThan(0);
    for (const action of used) {
      expect(action).toMatch(/^actions\/[a-z-]+@[0-9a-f]{40}$/);
    }
  });

  it('gives every job a time limit', () => {
    for (const job of jobs) {
      expect(job['timeout-minutes']).toBeGreaterThan(0);
    }
  });

  it('runs the quality gate in local mode after a clean install, on Linux and Windows, with Node.js 22', () => {
    const gate = workflow.jobs.gate;
    expect(gate.strategy.matrix.os).toEqual(['ubuntu-latest', 'windows-latest']);
    expect(gate['runs-on']).toBe('${{ matrix.os }}');
    const node = gate.steps.find((step) => step.uses?.startsWith('actions/setup-node@'));
    expect(node.with['node-version']).toBe(22);
    expect(runsOf(gate)).toEqual(['npm ci', 'npm run gate -- --local']);
    expect(scriptsOf()).toHaveProperty('gate');
  });

  it('keeps the reports of a gate run, also when it fails', () => {
    const upload = workflow.jobs.gate.steps.find((step) => step.uses?.startsWith('actions/upload-artifact@'));
    expect(upload.if).toBe('always()');
    expect(upload.with.path.trim().split(/\s+/)).toEqual(['coverage/', 'reports/mutation/', 'acceptance/reports/']);
  });

  it('runs Compose-mode commands 1, 2 and 3 as README.md lists them, then always tears down with command 5', () => {
    const compose = workflow.jobs.compose;
    const unconditional = compose.steps.filter((step) => step.run !== undefined && step.if === undefined);
    expect(unconditional.map((step) => step.run.trim())).toEqual([1, 2, 3].map(composeCommand));
    const teardown = compose.steps.find((step) => step.run?.trim() === composeCommand(5));
    expect(teardown.if).toBe('always()');
  });

  it('runs the tests of the standalone tools, which the gate does not run', () => {
    const tools = workflow.jobs.tools;
    const tested = tools.steps.filter((step) => step.run !== undefined);
    expect(tested.map((step) => [step['working-directory'], step.run.trim()])).toEqual([
      ['ui', 'npm test'],
      ['simulator', 'npm test'],
    ]);
    expect(scriptsOf('ui')).toHaveProperty('test');
    expect(scriptsOf('simulator')).toHaveProperty('test');
  });
});
