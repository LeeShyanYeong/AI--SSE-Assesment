// acceptance/README.md "Readings".
import { When } from '@cucumber/cucumber';
import { check, expectStatus } from '../support/lib/assert.mjs';
import { describe } from '../support/lib/http.mjs';
import { cellOrNull, hasColumn, rowsOf } from '../support/lib/tables.mjs';
import { FIXTURE_DAY, clockText, fixtureInstant } from '../support/lib/time.mjs';

const ID = '(\\S+)';
const TIME = '(\\d{2}:\\d{2}(?::\\d{2})?)';

/** `expect` values: the status each one means, and the `result` of a success body. */
const EXPECTATIONS = {
  accepted: { status: 201, result: 'ACCEPTED' },
  duplicate: { status: 200, result: 'DUPLICATE' },
  rejected: { status: 422 },
  invalid: { status: 400 },
};

function wattsOf(cell) {
  const watts = Number(cell);
  if (cell === '' || !Number.isFinite(watts)) {
    throw new Error(`watts cell "${cell}" is not a number.`);
  }
  return watts;
}

function isSuccess(exchange, expectation) {
  return exchange.status === expectation.status && exchange.body?.result === expectation.result;
}

// `readings arrive:` post each row in order. `arrival` pins the clock first.
// Optional `expect` (accepted 201, duplicate 200, rejected 422, invalid 400);
// without it the row must be accepted or a duplicate. Optional `code` is the
// error code; a blank `code` means no error code is expected.
When(/^readings arrive:$/, async function (table) {
  const rows = rowsOf(table, {
    required: ['source', 'event', 'measured', 'watts'],
    optional: ['arrival', 'expect', 'code'],
  });
  for (const [index, row] of rows.entries()) {
    const where = `row ${index + 1} (${row.source} ${row.event} measured ${row.measured})`;
    if (cellOrNull(row, 'arrival') !== null) {
      await this.pinClock(row.arrival);
    }
    const exchange = await this.readingRequest({
      source: row.source,
      event: row.event,
      measuredAt: fixtureInstant(row.measured),
      watts: wattsOf(row.watts),
    });
    this.last = exchange;
    const expected = cellOrNull(row, 'expect');
    if (expected === null) {
      check(
        isSuccess(exchange, EXPECTATIONS.accepted) || isSuccess(exchange, EXPECTATIONS.duplicate),
        `${where}: expected the reading to be accepted (201 ACCEPTED) or a duplicate (200 DUPLICATE), got ${describe(exchange)}`,
      );
    } else {
      const expectation = EXPECTATIONS[expected];
      check(expectation !== undefined, `${where}: unknown expect value "${expected}".`);
      expectStatus(exchange, expectation.status, `${where} (expect ${expected})`);
      if (expectation.result !== undefined) {
        check(
          exchange.body?.result === expectation.result,
          `${where}: expected result ${expectation.result}, got ${describe(exchange)}`,
        );
      }
    }
    if (hasColumn(row, 'code')) {
      const code = cellOrNull(row, 'code');
      if (code === null) {
        check(exchange.body?.code === undefined, `${where}: expected no error code, got ${describe(exchange)}`);
      } else {
        check(exchange.body?.code === code, `${where}: expected error code ${code}, got ${describe(exchange)}`);
      }
    }
  }
});

// `S1 reports e1 measured "18:08:00+08:00" with 40000 W`: measuredAt is the
// fixture day, `T` and the quoted text, sent as written.
When(new RegExp(`^${ID} reports ${ID} measured "([^"]*)" with (-?\\d+) W$`), async function (source, event, text, watts) {
  await this.call('POST', '/telemetry/readings', {
    as: 'gateway',
    body: { telemetrySourceId: source, eventId: event, measuredAt: `${FIXTURE_DAY}T${text}`, powerWatts: Number(watts) },
  });
});

// `S1 sends e1 measured 10:08 with 40000 W 10 times at once`: the same reading in concurrent requests.
When(
  new RegExp(`^${ID} sends ${ID} measured ${TIME} with (-?\\d+) W (\\d+) times at once$`),
  async function (source, event, measured, watts, times) {
    const reading = { source, event, measuredAt: fixtureInstant(measured), watts: Number(watts) };
    this.concurrent = await Promise.all(Array.from({ length: Number(times) }, () => this.readingRequest(reading)));
    this.last = undefined;
  },
);

// `200 readings from S1 arrive one after another`: event IDs p1 ... p200,
// 1000 W, measured one second apart and ending at the clock time. Timed.
When(new RegExp(`^(\\d+) readings from ${ID} arrive one after another$`), async function (count, source) {
  check(this.clockSeconds !== undefined, 'The clock must be pinned before readings are measured "ending at the clock time".');
  const total = Number(count);
  this.timings = [];
  for (let n = 1; n <= total; n += 1) {
    const measured = clockText(this.clockSeconds - (total - n));
    const exchange = await this.readingRequest({ source, event: `p${n}`, measuredAt: fixtureInstant(measured), watts: 1000 });
    check(isSuccess(exchange, EXPECTATIONS.accepted), `reading p${n}: expected 201 ACCEPTED, got ${describe(exchange)}`);
    this.timings.push(exchange.durationMs);
    this.last = exchange;
  }
});

// `Tenant B sends a reading for S1 as e9 measured 10:09 with 99000 W`: with that tenant's operator token.
When(
  new RegExp(`^(Tenant [AB]) sends a reading for ${ID} as ${ID} measured ${TIME} with (-?\\d+) W$`),
  async function (tenant, source, event, measured, watts) {
    this.last = await this.readingRequest({
      source,
      event,
      measuredAt: fixtureInstant(measured),
      watts: Number(watts),
      as: tenant,
    });
  },
);

// `the latest of A1 is read 100 times` / `the history of A1 is read 50 times`: sequential reads, timed.
When(new RegExp(`^the (latest|history) of ${ID} is read (\\d+) times$`), async function (view, asset, times) {
  this.timings = [];
  for (let n = 1; n <= Number(times); n += 1) {
    const exchange = await this.view(asset, view);
    expectStatus(exchange, 200, `read ${n} of the ${view} of ${asset}`);
    this.timings.push(exchange.durationMs);
    this.last = exchange;
  }
});
