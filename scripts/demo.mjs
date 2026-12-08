#!/usr/bin/env node
// `npm run demo`: a guided check of a running app with the telemetry simulator.
// It registers two inverters for Tenant A, runs simulator/simulate.mjs to send
// S1 and S2 readings (with duplicates, late readings and 0 W), tries Tenant B,
// replaces S1 with S4, and checks every answer through the API, printing PASS
// or FAIL for each check. Readings come from the simulator only; operator steps
// use the endpoints of blueprint §8.1. A convenience for people trying the app:
// not a gate stage and not a submission command of blueprint §9.2.
//
// Every run uses new IDs (A1-<tag>, S1-<tag>, ...), so it can run again against
// the same app. It needs the app's clock to be released: after a fixture or
// acceptance run, restart the app first.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ROOT } from './lib/run.mjs';

const USAGE = `Usage: npm run demo [-- --base-url <url>] [-- --stale]

Checks a running app (start it first with "npm run start:all") with the
telemetry simulator, and prints PASS or FAIL for each check.

  --base-url <url>  App address (env APP_BASE_URL, default http://localhost:8080)
  --stale           Also wait 5 minutes and 10 seconds, then check the STALE status
  --help            Show this help

Tokens come from TENANT_A_TOKEN, TENANT_B_TOKEN and GATEWAY_TOKEN, with the
local defaults. Exit code: 0 when every check passed, 1 when one failed,
2 for a bad command line.`;

const SIMULATOR = path.join(ROOT, 'simulator', 'simulate.mjs');
const DEFAULT_BASE_URL = 'http://localhost:8080';
const MAX_CLOCK_SKEW_MS = 30_000;
const STALE_WAIT_MS = 5 * 60_000 + 10_000;

class UsageError extends Error {}
class StepFailed extends Error {}

function parseCommandLine(argv, env) {
  const options = {
    baseUrl: env.APP_BASE_URL !== undefined && env.APP_BASE_URL !== '' ? env.APP_BASE_URL : DEFAULT_BASE_URL,
    stale: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--stale') {
      options.stale = true;
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else if (arg === '--base-url' && i + 1 < argv.length) {
      i += 1;
      options.baseUrl = argv[i];
    } else if (arg.startsWith('--base-url=')) {
      options.baseUrl = arg.slice('--base-url='.length);
    } else {
      throw new UsageError(`Unknown option: ${arg}`);
    }
  }
  options.baseUrl = options.baseUrl.replace(/\/+$/, '');
  return options;
}

function tokenFrom(env, name, fallback) {
  return env[name] !== undefined && env[name] !== '' ? env[name] : fallback;
}

let options;
try {
  options = parseCommandLine(process.argv.slice(2), process.env);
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

const { baseUrl } = options;
const TENANT_A = tokenFrom(process.env, 'TENANT_A_TOKEN', 'tenant-a-token');
const TENANT_B = tokenFrom(process.env, 'TENANT_B_TOKEN', 'tenant-b-token');

// New IDs on every run, so the demo never collides with an earlier run or with
// what you registered yourself in the web UI.
const tag = Date.now().toString(36).slice(-4);
const id = (name) => `${name}-${tag}`;
const A1 = id('A1');
const A2 = id('A2');
const S1 = id('S1');
const S2 = id('S2');
const S4 = id('S4');
const S9 = id('S9');

// ---------------------------------------------------------------- HTTP

async function call(method, urlPath, token, body) {
  const headers = { accept: 'application/json' };
  if (token !== undefined) {
    headers.authorization = `Bearer ${token}`;
  }
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  const response = await fetch(`${baseUrl}${urlPath}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const text = await response.text();
  let json;
  try {
    json = text === '' ? undefined : JSON.parse(text);
  } catch {
    json = undefined;
  }
  const shown = text.length > 220 ? `${text.slice(0, 217)}...` : text;
  console.log(`  ${method} ${urlPath} -> ${response.status} ${shown}`);
  return { status: response.status, body: json };
}

const get = (urlPath, token = TENANT_A) => call('GET', urlPath, token);
const post = (urlPath, body, token = TENANT_A) => call('POST', urlPath, token, body);

// ---------------------------------------------------------------- simulator

/** Runs the simulator, prints its output indented, and returns { code, lines }. */
function simulate(args) {
  const shownArgs = baseUrl === DEFAULT_BASE_URL ? args : ['--base-url', baseUrl, ...args];
  console.log(`  $ node simulator/simulate.mjs ${shownArgs.join(' ')}`);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SIMULATOR, '--base-url', baseUrl, ...args], {
      cwd: ROOT,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk) => (output += chunk.toString()));
    child.stderr.on('data', (chunk) => (output += chunk.toString()));
    child.on('error', reject);
    child.on('close', (code) => {
      const lines = output.split(/\r?\n/).filter((line) => line.trim() !== '');
      for (const line of lines) {
        console.log(`    ${line}`);
      }
      resolve({ code, lines });
    });
  });
}

/** Lines of readings the simulator sent with the given answer, e.g. "201 ACCEPTED". */
function sent(lines, answer) {
  return lines.filter((line) => line.endsWith(`-> ${answer}`));
}

/** The reading of a simulator line: { source, kw, measuredAt, late }. */
function readingOf(line) {
  const match = /^(\S+) \S+ at (\S+): ([\d.]+) kW( \[late\])?/.exec(line);
  if (match === null) {
    throw new StepFailed(`cannot read the simulator line: ${line}`);
  }
  return { source: match[1], measuredAt: match[2], kw: Number(match[3]), late: match[4] !== undefined };
}

// ---------------------------------------------------------------- checks

let passed = 0;

function check(condition, description, actual) {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${description}`);
    return;
  }
  console.log(`  FAIL  ${description}${actual === undefined ? '' : ` (got ${JSON.stringify(actual)})`}`);
  throw new StepFailed(description);
}

const sameInstant = (a, b) => typeof a === 'string' && typeof b === 'string' && Date.parse(a) === Date.parse(b);
const ordered = (readings) => readings.every((r, i) => i === 0 || Date.parse(readings[i - 1].measuredAt) <= Date.parse(r.measuredAt));

// ---------------------------------------------------------------- steps

const state = {};

const steps = [
  {
    title: `Register inverter ${A1} with source ${S1}, and ${A2} with ${S2}, as Tenant A`,
    req: 'Req. 1',
    run: async () => {
      const first = await post('/plants/P-A/inverters', { assetId: A1, telemetrySourceId: S1 });
      check(first.status === 201, `${A1} registered (201)`, first.status);
      const skew = Math.abs(Date.parse(first.body.assignedFrom) - Date.now());
      check(
        skew <= MAX_CLOCK_SKEW_MS,
        "the app's clock is this machine's time (if not, a fixture or acceptance run pinned it: restart npm run start:all)",
        first.body.assignedFrom,
      );
      const second = await post('/plants/P-A/inverters', { assetId: A2, telemetrySourceId: S2 });
      check(second.status === 201, `${A2} registered (201)`, second.status);
    },
  },
  {
    title: `Before any reading, ${A1} shows no reading`,
    req: 'Req. 3',
    run: async () => {
      const latest = await get(`/inverters/${A1}/latest`);
      check(latest.body?.status === 'NO_READING', 'status is NO_READING', latest.body?.status);
      check(latest.body.powerKw === null && latest.body.measuredAt === null, 'no power and no measurement time');
    },
  },
  {
    title: `The simulator sends ${S1} and ${S2} readings`,
    req: 'Req. 1, 2',
    run: async () => {
      const sim = await simulate(['--source', S1, '--source', S2, '--rounds', '3', '--interval', '2', '--profile', 'flat']);
      check(sim.code === 0, 'simulator exit code 0', sim.code);
      const accepted = sent(sim.lines, '201 ACCEPTED');
      check(accepted.length === 6, '6 readings accepted (201)', accepted.length);
      state.lastS1 = readingOf(accepted.filter((line) => line.startsWith(`${S1} `)).at(-1));
      state.lastS2 = readingOf(accepted.filter((line) => line.startsWith(`${S2} `)).at(-1));
    },
  },
  {
    title: `Latest and history: ${S1} readings belong to ${A1}, ${S2} readings to ${A2}`,
    req: 'Req. 1, 2, 3',
    run: async () => {
      const latest1 = await get(`/inverters/${A1}/latest`);
      check(latest1.body?.status === 'FRESH', `${A1} is FRESH`, latest1.body?.status);
      check(
        latest1.body.powerKw === state.lastS1.kw && sameInstant(latest1.body.measuredAt, state.lastS1.measuredAt),
        `${A1} shows the last ${S1} reading in kW, with its measurement time (${state.lastS1.kw} kW)`,
        latest1.body,
      );
      const latest2 = await get(`/inverters/${A2}/latest`);
      check(
        latest2.body?.status === 'FRESH' && latest2.body.powerKw === state.lastS2.kw,
        `${A2} is FRESH with the last ${S2} reading (${state.lastS2.kw} kW)`,
        latest2.body,
      );
      const history = await get(`/inverters/${A1}/history`);
      const readings = history.body?.readings ?? [];
      check(readings.length === 3, `${A1} history holds 3 readings`, readings.length);
      check(
        readings.every((r) => r.telemetrySourceId === S1),
        `every entry carries source ${S1}; no ${S2} reading`,
      );
      check(ordered(readings), 'history is ordered oldest to newest');
    },
  },
  {
    title: `Duplicates: every ${S1} reading is sent twice with the same event ID`,
    req: 'Req. 4',
    run: async () => {
      const before = (await get(`/inverters/${A1}/history`)).body.readings.length;
      const sim = await simulate(['--source', S1, '--rounds', '3', '--interval', '1', '--profile', 'flat', '--duplicate-rate', '1']);
      check(sim.code === 0, 'simulator exit code 0', sim.code);
      check(sent(sim.lines, '201 ACCEPTED').length === 3, '3 readings accepted (201)');
      check(sent(sim.lines, '200 DUPLICATE').length === 3, '3 resends answered 200 DUPLICATE');
      const after = (await get(`/inverters/${A1}/history`)).body.readings.length;
      check(after === before + 3, `history grew by 3, not 6 (${before} -> ${after})`, after);
    },
  },
  {
    title: `Late readings: some ${S2} readings arrive after a newer one`,
    req: 'Req. 4',
    run: async () => {
      const sim = await simulate(['--source', S2, '--rounds', '4', '--interval', '1', '--profile', 'flat', '--late-rate', '0.5', '--seed', '7']);
      check(sim.code === 0, 'simulator exit code 0', sim.code);
      const late = sent(sim.lines, '201 ACCEPTED').map(readingOf).filter((reading) => reading.late);
      check(late.length > 0, `late readings were accepted (${late.length})`, late.length);
      const readings = (await get(`/inverters/${A2}/history`)).body.readings;
      check(ordered(readings), 'history is still ordered by measurement time');
      const newest = readings.at(-1);
      const latest = await get(`/inverters/${A2}/latest`);
      check(
        sameInstant(latest.body?.measuredAt, newest.measuredAt) && latest.body.powerKw === newest.powerKw,
        'latest is the reading with the newest measurement time, not the last to arrive',
        latest.body,
      );
    },
  },
  {
    title: `Zero watts: ${S2} reports 0 W`,
    req: 'Req. 3',
    run: async () => {
      const sim = await simulate(['--source', S2, '--rounds', '1', '--peak-kw', '0']);
      check(sim.code === 0 && sent(sim.lines, '201 ACCEPTED').length === 1, '0 W reading accepted (201)', sim.code);
      const latest = await get(`/inverters/${A2}/latest`);
      check(latest.body?.status === 'FRESH' && latest.body.powerKw === 0, `${A2} is FRESH at 0 kW`, latest.body);
    },
  },
  {
    title: `Tenant B tries to read ${A1} and to replace its source`,
    req: 'Req. 5',
    run: async () => {
      for (const suffix of ['', '/latest', '/history']) {
        const denied = await get(`/inverters/${A1}${suffix}`, TENANT_B);
        check(denied.status === 404 && denied.body?.code === 'NOT_FOUND', `GET /inverters/${A1}${suffix} denied (404)`, denied.status);
      }
      const replace = await post(`/inverters/${A1}/replace`, { newTelemetrySourceId: S4 }, TENANT_B);
      check(replace.status === 404, 'replacement denied (404)', replace.status);
      const details = await get(`/inverters/${A1}`);
      check(
        details.body?.telemetrySourceId === S1 && details.body.assignments.length === 1,
        `${A1} is still assigned to ${S1}`,
        details.body,
      );
    },
  },
  {
    title: `Tenant A replaces ${A1}'s source ${S1} with ${S4}`,
    req: 'Req. 6, 7',
    run: async () => {
      const replace = await post(`/inverters/${A1}/replace`, { newTelemetrySourceId: S4 });
      check(
        replace.status === 200 && replace.body.previousTelemetrySourceId === S1 && replace.body.telemetrySourceId === S4,
        `replaced (200): ${S1} -> ${S4}, asset ID unchanged`,
        replace.body,
      );
      state.replacedAt = replace.body.replacedAt;
      const latest = await get(`/inverters/${A1}/latest`);
      check(
        latest.body?.status === 'NO_READING' && latest.body.telemetrySourceId === S4,
        `${A1} shows no reading yet from ${S4}`,
        latest.body,
      );
    },
  },
  {
    title: `The old source ${S1} keeps sending after the replacement`,
    req: 'Req. 6',
    run: async () => {
      const sim = await simulate(['--source', S1, '--rounds', '1', '--profile', 'flat']);
      check(sent(sim.lines, '422 OUTSIDE_ASSIGNMENT_WINDOW').length === 1, `rejected: 422 OUTSIDE_ASSIGNMENT_WINDOW (${S1}'s window has ended)`);
      check(sim.code === 1, 'simulator exit code 1, as expected for a rejection', sim.code);
    },
  },
  {
    title: `The new source ${S4} reports`,
    req: 'Req. 6, 7',
    run: async () => {
      const sim = await simulate(['--source', S4, '--rounds', '2', '--interval', '1', '--profile', 'flat']);
      check(sim.code === 0 && sent(sim.lines, '201 ACCEPTED').length === 2, '2 readings accepted (201)', sim.code);
      const latest = await get(`/inverters/${A1}/latest`);
      check(latest.body?.status === 'FRESH' && latest.body.telemetrySourceId === S4, `${A1} is FRESH from ${S4}`, latest.body);
      state.latestA1 = latest.body;
      const readings = (await get(`/inverters/${A1}/history`)).body.readings;
      const sources = new Set(readings.map((r) => r.telemetrySourceId));
      check(sources.has(S1) && sources.has(S4) && sources.size === 2, `history keeps the ${S1} and the ${S4} readings, each with its source ID`, [...sources]);
      check(ordered(readings), 'history is ordered oldest to newest');
      const details = await get(`/inverters/${A1}`);
      const [old, current] = details.body.assignments;
      check(
        old.telemetrySourceId === S1 && sameInstant(old.validTo, state.replacedAt) && current.telemetrySourceId === S4 && sameInstant(current.validFrom, state.replacedAt) && current.validTo === null,
        `${S1}'s window ends and ${S4}'s window starts at the replacement instant`,
        details.body.assignments,
      );
    },
  },
  {
    title: `Replace ${A1}'s source with ${S2}, which ${A2} uses`,
    req: 'Req. 6',
    run: async () => {
      const replace = await post(`/inverters/${A1}/replace`, { newTelemetrySourceId: S2 });
      check(replace.status === 409 && replace.body?.code === 'SOURCE_IN_USE', 'refused: 409 SOURCE_IN_USE', replace.status);
      const details = await get(`/inverters/${A1}`);
      check(details.body?.telemetrySourceId === S4, `${A1} still uses ${S4}`, details.body?.telemetrySourceId);
    },
  },
  {
    title: `A source no inverter has: ${S9}`,
    req: 'Req. 1',
    run: async () => {
      const sim = await simulate(['--source', S9, '--rounds', '1']);
      check(sent(sim.lines, '422 UNKNOWN_SOURCE').length === 1, 'rejected: 422 UNKNOWN_SOURCE');
      check(sim.code === 1, 'simulator exit code 1, as expected for a rejection', sim.code);
    },
  },
];

if (options.stale) {
  steps.push({
    title: `No readings for 5 minutes: ${A1} turns STALE`,
    req: 'Req. 3',
    run: async () => {
      console.log(`  Waiting ${STALE_WAIT_MS / 1000} s without sending anything ...`);
      for (let left = STALE_WAIT_MS; left > 0; left -= 60_000) {
        await delay(Math.min(left, 60_000));
        const remaining = Math.max(left - 60_000, 0);
        if (remaining > 0) {
          console.log(`  ... ${Math.ceil(remaining / 1000)} s left`);
        }
      }
      const latest = await get(`/inverters/${A1}/latest`);
      check(latest.body?.status === 'STALE', `${A1} is STALE`, latest.body?.status);
      check(
        latest.body.powerKw === state.latestA1.powerKw && sameInstant(latest.body.measuredAt, state.latestA1.measuredAt),
        'it still shows the last value and its measurement time',
        latest.body,
      );
    },
  });
}

// ---------------------------------------------------------------- run

async function main() {
  console.log(`Demo against ${baseUrl}. IDs of this run end in "-${tag}".`);
  try {
    const health = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(5_000) });
    if (health.status !== 200) {
      console.error(`GET /health answered ${health.status}: the app is not ready.`);
      return 1;
    }
  } catch {
    console.error(`No app answers at ${baseUrl}. Start it first with "npm run start:all", then run "npm run demo" in a second terminal.`);
    return 1;
  }

  for (const [index, step] of steps.entries()) {
    console.log(`\n[${index + 1}/${steps.length}] ${step.title}  (${step.req})`);
    try {
      await step.run();
    } catch (error) {
      const reason = error instanceof StepFailed ? error.message : error instanceof Error ? error.message : String(error);
      console.log(`\nDEMO FAILED at step ${index + 1}: ${reason}. ${passed} check(s) passed before it.`);
      return 1;
    }
  }

  console.log(`\nDEMO PASSED: all ${passed} checks in ${steps.length} steps passed.`);
  if (!options.stale) {
    console.log('Not checked: the STALE status after 5 minutes. Run "npm run demo -- --stale" to wait for it.');
  }
  console.log(
    `See it in the web UI (http://localhost:8081 with npm run start:all): Tenant A, "Show an existing inverter", ${A1} and ${A2}.`,
  );
  return 0;
}

process.exitCode = await main();
