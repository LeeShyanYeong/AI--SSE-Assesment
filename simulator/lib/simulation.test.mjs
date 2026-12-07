import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseOptions } from './options.mjs';
import { FatalError, runSimulation } from './simulation.mjs';

const START = Date.parse('2026-01-15T12:00:00Z');

/**
 * A fake app: `routes` maps "METHOD /path" to a function (call) => [status, body].
 * Records every call with its parsed body and headers.
 */
function fakeApp(routes) {
  const calls = [];
  const fetch = async (url, init) => {
    const path = new URL(url).pathname;
    const call = {
      method: init.method,
      path,
      authorization: init.headers.authorization,
      body: init.body === undefined ? undefined : JSON.parse(init.body),
    };
    calls.push(call);
    const route = routes[`${init.method} ${path}`];
    if (route === undefined) {
      return new Response(JSON.stringify({ code: 'NOT_FOUND', message: 'no route' }), { status: 404 });
    }
    const [status, body] = route(call);
    return new Response(body === undefined ? null : JSON.stringify(body), { status });
  };
  return { fetch, calls };
}

/** A fake clock that moves only when the simulation sleeps. */
function deps(fetch, overrides = {}) {
  let time = START;
  const lines = [];
  return {
    lines,
    deps: {
      fetch,
      now: () => time,
      sleep: async (ms) => {
        time += ms;
      },
      log: (line) => lines.push(line),
      ...overrides,
    },
  };
}

const accept = (call) => [201, { result: 'ACCEPTED', telemetrySourceId: call.body.telemetrySourceId, eventId: call.body.eventId }];
const healthy = () => [200, { status: 'UP' }];

describe('runSimulation', () => {
  it('registers a missing inverter, then sends one reading per round at the interval', async () => {
    const app = fakeApp({
      'GET /health': healthy,
      'GET /inverters/A1': () => [404, { code: 'NOT_FOUND', message: 'no asset' }],
      'POST /plants/P-A/inverters': () => [201, { assetId: 'A1' }],
      'POST /telemetry/readings': accept,
    });
    const run = deps(app.fetch);
    const options = parseOptions(['--inverter', 'A1:S1', '--rounds', '3', '--interval', '10', '--profile', 'flat', '--noise', '0', '--seed', '1']);

    const summary = await runSimulation(options, run.deps);

    assert.deepEqual(summary, { sent: 3, accepted: 3, duplicate: 0, rejected: {}, failed: 0, problems: 0 });
    assert.deepEqual(app.calls.map((call) => `${call.method} ${call.path}`), [
      'GET /health',
      'GET /inverters/A1',
      'POST /plants/P-A/inverters',
      'POST /telemetry/readings',
      'POST /telemetry/readings',
      'POST /telemetry/readings',
    ]);
    assert.deepEqual(app.calls[2].body, { assetId: 'A1', telemetrySourceId: 'S1' });
    assert.equal(app.calls[1].authorization, 'Bearer tenant-a-token');
    const readings = app.calls.slice(3);
    for (const call of readings) {
      assert.equal(call.authorization, 'Bearer telemetry-gateway-token');
      assert.equal(call.body.telemetrySourceId, 'S1');
      assert.equal(call.body.powerWatts, 50_000);
    }
    assert.deepEqual(readings.map((call) => call.body.measuredAt), [
      '2026-01-15T12:00:00.000Z',
      '2026-01-15T12:00:10.000Z',
      '2026-01-15T12:00:20.000Z',
    ]);
    assert.equal(new Set(readings.map((call) => call.body.eventId)).size, 3);
    assert.match(run.lines.at(-1), /^Done: 3 sent, 3 accepted, 0 duplicate, 0 rejected, 0 failed\.$/);
  });

  it('keeps an inverter that already exists with the same source', async () => {
    const app = fakeApp({
      'GET /health': healthy,
      'GET /inverters/A1': () => [200, { assetId: 'A1', telemetrySourceId: 'S1' }],
      'POST /telemetry/readings': accept,
    });
    const run = deps(app.fetch);
    await runSimulation(parseOptions(['--inverter', 'A1:S1', '--rounds', '1']), run.deps);
    assert.ok(!app.calls.some((call) => call.path === '/plants/P-A/inverters'));
    assert.ok(run.lines.some((line) => line.includes('already registered')));
  });

  it('stops when the inverter exists with another source', async () => {
    const app = fakeApp({
      'GET /health': healthy,
      'GET /inverters/A1': () => [200, { assetId: 'A1', telemetrySourceId: 'S4' }],
    });
    await assert.rejects(runSimulation(parseOptions(['--inverter', 'A1:S1', '--rounds', '1']), deps(app.fetch).deps), (error) => {
      assert.ok(error instanceof FatalError);
      assert.match(error.message, /active source is S4/);
      return true;
    });
  });

  it('explains a registration refused with SOURCE_IN_USE or an unknown plant', async () => {
    for (const [code, pattern] of [
      ['SOURCE_IN_USE', /another source ID/],
      ['NOT_FOUND', /plant P-A is not in the tenant/],
    ]) {
      const app = fakeApp({
        'GET /health': healthy,
        'GET /inverters/A1': () => [404, { code: 'NOT_FOUND', message: '' }],
        'POST /plants/P-A/inverters': () => [code === 'NOT_FOUND' ? 404 : 409, { code, message: '' }],
      });
      await assert.rejects(runSimulation(parseOptions(['--inverter', 'A1:S1', '--rounds', '1']), deps(app.fetch).deps), pattern);
    }
  });

  it('stops when the app is not running or not ready', async () => {
    const down = async () => {
      throw new TypeError('fetch failed', { cause: new Error('connect ECONNREFUSED') });
    };
    await assert.rejects(runSimulation(parseOptions(['--rounds', '1']), deps(down).deps), /ECONNREFUSED.*npm run start:local/);
    const refused = async () => {
      const cause = Object.assign(new AggregateError([], ''), { code: 'ECONNREFUSED' });
      throw new TypeError('fetch failed', { cause });
    };
    await assert.rejects(runSimulation(parseOptions(['--rounds', '1']), deps(refused).deps), /8080: ECONNREFUSED\. Start it/);
    const noCause = async () => {
      throw new TypeError('fetch failed');
    };
    await assert.rejects(runSimulation(parseOptions(['--rounds', '1']), deps(noCause).deps), /8080: fetch failed\. Start it/);
    const starting = fakeApp({ 'GET /health': () => [503, { code: 'UNAVAILABLE', message: 'migrating' }] });
    await assert.rejects(runSimulation(parseOptions(['--rounds', '1']), deps(starting.fetch).deps), /answered 503/);
  });

  it('stops at once on a wrong token instead of repeating the request', async () => {
    const app = fakeApp({
      'GET /health': healthy,
      'POST /telemetry/readings': () => [401, { code: 'UNAUTHENTICATED', message: 'unknown token' }],
    });
    await assert.rejects(
      runSimulation(parseOptions(['--skip-register', '--rounds', '5', '--gateway-token', 'wrong']), deps(app.fetch).deps),
      /answered 401: UNAUTHENTICATED/,
    );
    assert.equal(app.calls.filter((call) => call.path === '/telemetry/readings').length, 1);
  });

  it('counts duplicates, rejections and failures and gives a hint for each rejection', async () => {
    const statuses = [
      [201, { result: 'ACCEPTED' }],
      [200, { result: 'DUPLICATE' }],
      [422, { code: 'FUTURE_MEASUREMENT', message: '' }],
      [500, { code: 'INTERNAL', message: '' }],
    ];
    let next = 0;
    const app = fakeApp({
      'GET /health': healthy,
      'POST /telemetry/readings': () => statuses[next++],
    });
    const run = deps(app.fetch);
    const summary = await runSimulation(parseOptions(['--skip-register', '--rounds', '4']), run.deps);
    assert.deepEqual(summary, { sent: 4, accepted: 1, duplicate: 1, rejected: { FUTURE_MEASUREMENT: 1 }, failed: 1, problems: 2 });
    assert.ok(run.lines.some((line) => line.includes('hint:') && line.includes('--reset')));
    assert.match(run.lines.at(-1), /rejected: 1 FUTURE_MEASUREMENT, 1 failed\.$/);
  });

  it('counts a reading that cannot reach the app as failed and carries on', async () => {
    let first = true;
    const fetch = async (url, init) => {
      if (new URL(url).pathname === '/telemetry/readings' && first) {
        first = false;
        throw new TypeError('fetch failed');
      }
      return new Response(JSON.stringify({ result: 'ACCEPTED' }), { status: init.method === 'GET' ? 200 : 201 });
    };
    const summary = await runSimulation(parseOptions(['--skip-register', '--rounds', '2']), deps(fetch).deps);
    assert.equal(summary.failed, 1);
    assert.equal(summary.accepted, 1);
  });

  it('sends duplicates with the same event ID and late readings after newer ones', async () => {
    const app = fakeApp({
      'GET /health': healthy,
      'POST /telemetry/readings': (call) => {
        const seen = app.calls.filter((c) => c.body?.eventId === call.body.eventId).length > 1;
        return seen ? [200, { result: 'DUPLICATE' }] : accept(call);
      },
    });
    const options = parseOptions(['--skip-register', '--rounds', '20', '--duplicate-rate', '0.3', '--late-rate', '0.3', '--seed', '3']);
    const summary = await runSimulation(options, deps(app.fetch).deps);
    const readings = app.calls.filter((call) => call.path === '/telemetry/readings').map((call) => call.body);
    const eventIds = new Set(readings.map((body) => body.eventId));
    assert.equal(eventIds.size, 20, 'every planned reading is sent, held ones included');
    assert.equal(summary.accepted, 20);
    assert.equal(summary.duplicate, readings.length - 20);
    assert.ok(summary.duplicate > 0, 'the seed produces at least one duplicate');
    const outOfOrder = readings.some((body, i) => i > 0 && Date.parse(body.measuredAt) < Date.parse(readings[i - 1].measuredAt));
    assert.ok(outOfOrder, 'the seed produces at least one late reading');
  });

  it('resets the app first when asked, and refuses outside the test profile', async () => {
    const app = fakeApp({ 'GET /health': healthy, 'POST /_test/reset': () => [204, undefined], 'POST /telemetry/readings': accept });
    await runSimulation(parseOptions(['--skip-register', '--reset', '--rounds', '1']), deps(app.fetch).deps);
    assert.deepEqual(app.calls.slice(0, 2).map((call) => call.path), ['/health', '/_test/reset']);

    const production = fakeApp({ 'GET /health': healthy });
    await assert.rejects(
      runSimulation(parseOptions(['--skip-register', '--reset', '--rounds', '1']), deps(production.fetch).deps),
      /does not run the test profile/,
    );
  });

  it('sends nothing on a dry run', async () => {
    const app = fakeApp({});
    const run = deps(app.fetch);
    const summary = await runSimulation(parseOptions(['--dry-run', '--rounds', '2', '--inverter', 'A1:S1', '--inverter', 'A2:S2']), run.deps);
    assert.equal(app.calls.length, 0);
    assert.equal(summary.sent, 4);
    assert.equal(run.lines.filter((line) => line.endsWith('(dry run)')).length, 4);
  });

  it('stops after the current round when the signal is aborted, sending held readings', async () => {
    const controller = new AbortController();
    const app = fakeApp({ 'GET /health': healthy, 'POST /telemetry/readings': accept });
    const run = deps(app.fetch, {
      signal: controller.signal,
      sleep: async (_ms, signal) => {
        controller.abort();
        signal.throwIfAborted();
      },
    });
    const summary = await runSimulation(parseOptions(['--skip-register', '--late-rate', '1']), run.deps);
    assert.equal(summary.sent, 1, 'the held reading of round 1 is sent before stopping');
    assert.match(run.lines.at(-2), /\[late\]/);
  });
});
