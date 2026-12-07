// acceptance/README.md "State". State is read as Tenant A unless a table has a `tenant` column.
import { Then } from '@cucumber/cucumber';
import { check, expectError, expectStatus, objectBody } from '../support/lib/assert.mjs';
import { describe } from '../support/lib/http.mjs';
import { cellOrNull, mismatches, rowsOf } from '../support/lib/tables.mjs';

const LATEST_COLUMNS = {
  status: { field: 'status', kind: 'text' },
  kW: { field: 'powerKw', kind: 'kw' },
  measured: { field: 'measuredAt', kind: 'time' },
  source: { field: 'telemetrySourceId', kind: 'text' },
};

const HISTORY_COLUMNS = {
  measured: { field: 'measuredAt', kind: 'time' },
  source: { field: 'telemetrySourceId', kind: 'text' },
  event: { field: 'eventId', kind: 'text' },
  kW: { field: 'powerKw', kind: 'kw' },
};

const ASSIGNMENT_COLUMNS = {
  source: { field: 'telemetrySourceId', kind: 'text' },
  from: { field: 'validFrom', kind: 'time' },
  to: { field: 'validTo', kind: 'time' },
};

function tenantOf(row) {
  return cellOrNull(row, 'tenant') ?? 'Tenant A';
}

/** GET /inverters/{asset}/history: 200 with a `readings` array. */
async function readHistory(world, asset, tenant = 'Tenant A') {
  const exchange = await world.view(asset, 'history', tenant);
  expectStatus(exchange, 200, `GET the history of ${asset}`);
  const readings = objectBody(exchange, `the history of ${asset}`).readings;
  check(Array.isArray(readings), `Expected the history of ${asset} to have a readings array, got ${describe(exchange)}`);
  return { exchange, readings };
}

/** GET /inverters/{asset}: 200 with an `assignments` array. */
async function readDetails(world, asset, tenant = 'Tenant A') {
  const exchange = await world.view(asset, 'details', tenant);
  expectStatus(exchange, 200, `GET the details of ${asset}`);
  const body = objectBody(exchange, `the details of ${asset}`);
  check(Array.isArray(body.assignments), `Expected the details of ${asset} to have an assignments array, got ${describe(exchange)}`);
  return { exchange, body, assignments: body.assignments };
}

function openWindows(assignments) {
  return assignments.filter((assignment) => assignment !== null && typeof assignment === 'object' && assignment.validTo === null);
}

// `latest readings are:` check /latest per row. Optional `at` pins the clock
// first. Optional `source` is the active source. Columns left out are not checked.
Then(/^latest readings are:$/, async function (table) {
  const rows = rowsOf(table, { required: ['asset'], optional: ['at', 'status', 'kW', 'measured', 'source', 'tenant'] });
  for (const [index, row] of rows.entries()) {
    if (cellOrNull(row, 'at') !== null) {
      await this.pinClock(row.at);
    }
    const exchange = await this.view(row.asset, 'latest', tenantOf(row));
    const where = `row ${index + 1} (${row.asset}${row.at ? ` at ${row.at}` : ''})`;
    expectStatus(exchange, 200, `${where}: GET the latest of ${row.asset}`);
    const problems = mismatches(row, objectBody(exchange, where), LATEST_COLUMNS);
    check(problems.length === 0, `${where}: ${problems.join('; ')}. Response: ${describe(exchange)}`);
  }
});

// `history of A1 is:` the exact history, oldest first: these rows and no others.
Then(/^history of (\S+) is:$/, async function (asset, table) {
  const rows = rowsOf(table, { optional: ['measured', 'source', 'event', 'kW', 'tenant'] });
  const tenants = new Set(rows.map(tenantOf));
  check(tenants.size <= 1, 'All rows of one history table must name the same tenant.');
  const { exchange, readings } = await readHistory(this, asset, [...tenants][0] ?? 'Tenant A');
  check(
    readings.length === rows.length,
    `Expected the history of ${asset} to have exactly ${rows.length} reading(s), got ${readings.length}: ${describe(exchange)}`,
  );
  for (const [index, row] of rows.entries()) {
    const problems = mismatches(row, readings[index], HISTORY_COLUMNS);
    check(problems.length === 0, `History of ${asset}, reading ${index + 1}: ${problems.join('; ')}. Response: ${describe(exchange)}`);
  }
});

// `A1 has no history`: the history is empty.
Then(/^(\S+) has no history$/, async function (asset) {
  const { exchange, readings } = await readHistory(this, asset);
  check(readings.length === 0, `Expected the history of ${asset} to be empty, got ${describe(exchange)}`);
});

// `A1 has assignments:` the asset's source windows in order, exactly. A blank `to` means still active.
Then(/^(\S+) has assignments:$/, async function (asset, table) {
  const rows = rowsOf(table, { optional: ['source', 'from', 'to'] });
  const { exchange, assignments } = await readDetails(this, asset);
  check(
    assignments.length === rows.length,
    `Expected ${asset} to have exactly ${rows.length} assignment(s), got ${assignments.length}: ${describe(exchange)}`,
  );
  for (const [index, row] of rows.entries()) {
    const problems = mismatches(row, assignments[index], ASSIGNMENT_COLUMNS);
    check(problems.length === 0, `Assignment ${index + 1} of ${asset}: ${problems.join('; ')}. Response: ${describe(exchange)}`);
  }
});

// `A1 has one active source S4`: the asset's active source is S4 and no other window is open.
Then(/^(\S+) has one active source (\S+)$/, async function (asset, source) {
  const { exchange, body, assignments } = await readDetails(this, asset);
  const open = openWindows(assignments);
  check(
    open.length === 1 && open[0].telemetrySourceId === source,
    `Expected exactly one open window, for ${source}; got ${open.length} open: ${describe(exchange)}`,
  );
  check(body.telemetrySourceId === source, `Expected the active source of ${asset} to be ${source}, got ${describe(exchange)}`);
});

// `A1 has exactly one active source`: exactly one window is open, whichever source won.
Then(/^(\S+) has exactly one active source$/, async function (asset) {
  const { exchange, body, assignments } = await readDetails(this, asset);
  const open = openWindows(assignments);
  check(open.length === 1, `Expected exactly one open window, got ${open.length}: ${describe(exchange)}`);
  check(
    body.telemetrySourceId === open[0].telemetrySourceId,
    `Expected the active source to be the open window's source, got ${describe(exchange)}`,
  );
});

// `Tenant B is denied the details, latest and history of A1`: all three return 404 NOT_FOUND.
Then(/^(Tenant [AB]) is denied the details, latest and history of (\S+)$/, async function (tenant, asset) {
  for (const view of ['details', 'latest', 'history']) {
    const exchange = await this.view(asset, view, tenant);
    expectError(exchange, 404, 'NOT_FOUND', `${tenant} reading the ${view} of ${asset}`);
  }
});
