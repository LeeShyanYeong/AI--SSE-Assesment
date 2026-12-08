// The simulation run: checks that the app is up, then posts one reading per
// telemetry source per round over HTTP, as the telemetry gateway. It registers
// nothing and never calls an operator endpoint. Time, sleeping, HTTP and output
// are passed in, so a test can drive a whole run without a network or a real clock.
import { createPlanner, createRandom } from './readings.mjs';

const REQUEST_TIMEOUT_MS = 10_000;

/** The app cannot be used as configured. The CLI prints the message and exits 1. */
export class FatalError extends Error {}

/**
 * Runs the simulation and returns the summary
 * { sent, accepted, duplicate, rejected: { [code]: count }, failed, problems }.
 * `deps`: { fetch, now, sleep(ms, signal), log, signal }.
 */
export async function runSimulation(options, deps) {
  const { now, sleep, log, signal } = deps;
  const http = createHttp(options.baseUrl, deps.fetch);
  const summary = { sent: 0, accepted: 0, duplicate: 0, rejected: {}, failed: 0, problems: 0 };
  const startedAt = now();
  const planner = createPlanner({
    ...options,
    runId: startedAt.toString(36),
    random: createRandom(options.seed ?? startedAt % 2 ** 32),
  });

  const rounds = options.rounds === null ? 'until stopped' : `${options.rounds} round(s)`;
  log(
    `Simulating source(s) ${options.sources.join(', ')} against ${options.baseUrl}: ` +
      `one reading each every ${options.intervalMs / 1000} s, ${rounds}, ${options.profile} profile, peak ${options.peakKw} kW.`,
  );

  if (options.dryRun) {
    log('Dry run: nothing is sent.');
  } else {
    await checkHealth(http);
  }

  const deliver = async (send) => {
    const line = describeSend(send);
    if (options.dryRun) {
      summary.sent += 1;
      log(`${line}  (dry run)`);
      return;
    }
    let response;
    try {
      response = await http.request('POST', '/telemetry/readings', { token: options.gatewayToken, body: send.body });
    } catch (error) {
      summary.sent += 1;
      summary.failed += 1;
      log(`${line}  -> failed: ${error.message}`);
      return;
    }
    summary.sent += 1;
    recordOutcome(summary, send, response, line, log);
  };

  for (let round = 1; options.rounds === null || round <= options.rounds; round += 1) {
    if (signal?.aborted) {
      break;
    }
    for (const send of planner.next(now())) {
      await deliver(send);
    }
    if (options.rounds !== null && round === options.rounds) {
      break;
    }
    const wait = startedAt + round * options.intervalMs - now();
    try {
      await sleep(Math.max(wait, 0), signal);
    } catch (error) {
      if (signal?.aborted) {
        break;
      }
      throw error;
    }
  }
  for (const send of planner.flush()) {
    await deliver(send);
  }

  summary.problems = summary.failed + Object.values(summary.rejected).reduce((total, count) => total + count, 0);
  log(options.dryRun ? `Done (dry run): ${summary.sent} reading(s) planned, nothing sent.` : formatSummary(summary));
  return summary;
}

function createHttp(baseUrl, fetchImpl) {
  return {
    async request(method, path, { token, body } = {}) {
      const headers = { accept: 'application/json' };
      if (token !== undefined) {
        headers.authorization = `Bearer ${token}`;
      }
      if (body !== undefined) {
        headers['content-type'] = 'application/json';
      }
      let response;
      try {
        response = await fetchImpl(`${baseUrl}${path}`, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
      } catch (error) {
        // A refused connection can be an AggregateError with an empty message; its code says what happened.
        const cause = error instanceof Error ? error.cause : undefined;
        const reason = cause?.code ?? (cause?.message || (error instanceof Error ? error.message : String(error)));
        throw new Error(`${method} ${path} could not reach the app at ${baseUrl}: ${reason}`, { cause: error });
      }
      const text = await response.text();
      let parsed;
      try {
        parsed = text === '' ? undefined : JSON.parse(text);
      } catch {
        parsed = undefined;
      }
      return { status: response.status, body: parsed, text };
    },
  };
}

async function checkHealth(http) {
  let response;
  try {
    response = await http.request('GET', '/health');
  } catch (error) {
    throw new FatalError(`${error.message}. Start it first, for example with "npm run start:local".`);
  }
  if (response.status !== 200) {
    throw new FatalError(`GET /health answered ${response.status}: the app is not ready. ${response.text}`.trim());
  }
}

function recordOutcome(summary, send, response, line, log) {
  const code = response.body?.result ?? response.body?.code ?? '';
  log(`${line}  -> ${response.status} ${code}`.trimEnd());
  if (response.status === 201) {
    summary.accepted += 1;
  } else if (response.status === 200) {
    summary.duplicate += 1;
  } else if (response.status === 422) {
    summary.rejected[code] = (summary.rejected[code] ?? 0) + 1;
    const hint = REJECTION_HINTS[code];
    if (hint !== undefined) {
      log(`   hint: ${hint}`);
    }
  } else if (response.status === 400 || response.status === 401 || response.status === 403) {
    // The same request would fail every round: stop instead of repeating it.
    throw new FatalError(`POST /telemetry/readings answered ${response.status}: ${explain(response)}`);
  } else {
    summary.failed += 1;
  }
}

const REJECTION_HINTS = {
  UNKNOWN_SOURCE:
    'no inverter has this source. Register one with it in the app first (web UI or POST /plants/{plantId}/inverters).',
  OUTSIDE_ASSIGNMENT_WINDOW: 'the source was replaced before this measurement time. Send readings for the active source.',
  FUTURE_MEASUREMENT:
    "the app's clock is behind this machine's. If an acceptance run left it pinned, restart the app.",
};

function explain(response) {
  if (response.body?.code !== undefined) {
    return `${response.body.code}: ${response.body.message ?? ''}`.trim();
  }
  return response.text === '' ? '(empty body)' : response.text;
}

function describeSend({ kind, body }) {
  const kw = (body.powerWatts / 1000).toFixed(3);
  const tag = kind === 'on-time' ? '' : ` [${kind}]`;
  return `${body.telemetrySourceId} ${body.eventId} at ${body.measuredAt}: ${kw} kW${tag}`;
}

function formatSummary(summary) {
  const rejected = Object.entries(summary.rejected)
    .map(([code, count]) => `${count} ${code}`)
    .join(', ');
  return (
    `Done: ${summary.sent} sent, ${summary.accepted} accepted, ${summary.duplicate} duplicate, ` +
    `${rejected === '' ? '0 rejected' : `rejected: ${rejected}`}, ${summary.failed} failed.`
  );
}
