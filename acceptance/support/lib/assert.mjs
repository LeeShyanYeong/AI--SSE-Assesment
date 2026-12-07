// Assertions for step definitions. Every failure names the request and the
// response, so a red run says why it is red.
import { describe } from './http.mjs';

export function check(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

export function expectStatus(exchange, status, what = 'the request') {
  check(exchange !== undefined, `Expected ${what} to have been sent.`);
  check(exchange.status === status, `Expected ${what} to return ${status}, got ${describe(exchange)}`);
}

/** Status and error code of a response (`it is rejected with 409 SOURCE_IN_USE`). */
export function expectError(exchange, status, code, what = 'the request') {
  expectStatus(exchange, status, what);
  check(
    exchange.body !== null && typeof exchange.body === 'object' && exchange.body.code === code,
    `Expected ${what} to have error code ${code}, got ${describe(exchange)}`,
  );
}

/** A response body as an object, or a failure that shows the response. */
export function objectBody(exchange, what = 'the response') {
  check(
    exchange.body !== null && typeof exchange.body === 'object' && !Array.isArray(exchange.body),
    `Expected ${what} to have a JSON object body, got ${describe(exchange)}`,
  );
  return exchange.body;
}
