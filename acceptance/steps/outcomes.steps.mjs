// acceptance/README.md "Outcomes".
import { Then } from '@cucumber/cucumber';
import { check, expectError, expectStatus, objectBody } from '../support/lib/assert.mjs';
import { describe } from '../support/lib/http.mjs';
import { p95 } from '../support/lib/stats.mjs';

function statuses(exchanges) {
  return exchanges.map((exchange) => exchange.status).join(', ');
}

// `the response is 201`: HTTP status of the last request.
Then(/^the response is (\d{3})$/, function (status) {
  expectStatus(this.last, Number(status), 'the last request');
});

// `the request is denied`: 404 NOT_FOUND (cross-tenant, ADR-008).
Then(/^the request is denied$/, function () {
  expectError(this.last, 404, 'NOT_FOUND', 'the last request');
});

// `it is rejected with 409 SOURCE_IN_USE`: status and error code of the last request.
Then(/^it is rejected with (\d{3}) ([A-Z][A-Z_]*)$/, function (status, code) {
  expectError(this.last, Number(status), code, 'the last request');
});

// `the reading is accepted`: 201 ACCEPTED.
Then(/^the reading is accepted$/, function () {
  expectStatus(this.last, 201, 'the reading');
  check(this.last.body?.result === 'ACCEPTED', `Expected result ACCEPTED, got ${describe(this.last)}`);
});

// `the reading is invalid`: 400 INVALID_REQUEST.
Then(/^the reading is invalid$/, function () {
  expectError(this.last, 400, 'INVALID_REQUEST', 'the reading');
});

// `1 accepted and 9 duplicates`: count of 201 and 200 among the concurrent requests.
Then(/^(\d+) accepted and (\d+) duplicates?$/, function (accepted, duplicates) {
  check(this.concurrent.length > 0, 'No concurrent requests were sent by the previous step.');
  const created = this.concurrent.filter((exchange) => exchange.status === 201).length;
  const ok = this.concurrent.filter((exchange) => exchange.status === 200).length;
  check(
    created === Number(accepted) && ok === Number(duplicates),
    `Expected ${accepted} x 201 and ${duplicates} x 200, got statuses ${statuses(this.concurrent)}; first: ${describe(this.concurrent[0])}`,
  );
});

// `exactly one replacement succeeds`: one 200; every other response is 409.
Then(/^exactly one replacement succeeds$/, function () {
  check(this.concurrent.length > 1, 'The previous step did not send concurrent replacements.');
  const succeeded = this.concurrent.filter((exchange) => exchange.status === 200);
  const others = this.concurrent.filter((exchange) => exchange.status !== 200);
  check(
    succeeded.length === 1 && others.every((exchange) => exchange.status === 409),
    `Expected one 200 and only 409 otherwise, got statuses ${statuses(this.concurrent)}: ${this.concurrent.map(describe).join(' | ')}`,
  );
});

// `the error has a code and a message`: the body is { code, message }.
Then(/^the error has a code and a message$/, function () {
  check(this.last !== undefined, 'No request was sent.');
  const body = objectBody(this.last, 'the error');
  const keys = Object.keys(body).sort();
  check(
    keys.length === 2 && keys[0] === 'code' && keys[1] === 'message',
    `Expected the error body to be exactly { code, message }, got ${describe(this.last)}`,
  );
  check(
    typeof body.code === 'string' && body.code !== '' && typeof body.message === 'string' && body.message !== '',
    `Expected a non-empty string code and message, got ${describe(this.last)}`,
  );
});

// `the response has header X-Request-Id`: present and not empty.
Then(/^the response has header (\S+)$/, function (name) {
  check(this.last !== undefined, 'No request was sent.');
  const value = this.last.headers.get(name);
  check(value !== null && value.trim() !== '', `Expected header ${name} to be present and not empty, got ${JSON.stringify(value)}.`);
});

// `p95 response time is at most 200 ms`: 95th percentile of the timed requests of the previous step.
Then(/^p95 response time is at most (\d+) ms$/, function (limit) {
  const value = p95(this.timings);
  this.log(`p95 = ${value.toFixed(1)} ms over ${this.timings.length} requests (limit ${limit} ms)`);
  console.log(`      p95 = ${value.toFixed(1)} ms over ${this.timings.length} requests (limit ${limit} ms)`);
  check(value <= Number(limit), `p95 response time ${value.toFixed(1)} ms is above ${limit} ms.`);
});
