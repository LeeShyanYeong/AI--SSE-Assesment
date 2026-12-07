/**
 * Field rules of blueprint §8.2. A request that breaks one is
 * 400 INVALID_REQUEST. Unknown fields are ignored.
 */
import { AppError } from '../errors/index.js';
import { parseInstant, type Instant } from '../../platform/time/index.js';
import { numberLiteral } from './json-body.js';
import { wholeNumberUpTo } from './json-number.js';

export type Validated<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly message: string };

/**
 * Checks one present value of a named field. `literal` is the text of a
 * number value as the client sent it, when the body came from parseJsonBody.
 */
export type FieldRule<T> = (field: string, value: unknown, literal?: string) => Validated<T>;

type RuleValue<R> = R extends FieldRule<infer T> ? T : never;
export type ValidatedFields<S> = { -readonly [K in keyof S]: RuleValue<S[K]> };

/** Largest accepted power: 1,000,000,000,000 W. */
export const MAX_POWER_WATTS = 1_000_000_000_000;

const IDENTIFIER = /^[A-Za-z0-9._-]{1,64}$/;

const valid = <T>(value: T): Validated<T> => ({ ok: true, value });
const invalid = (message: string): Validated<never> => ({ ok: false, message });

/** `assetId`, `plantId`, `telemetrySourceId`, `newTelemetrySourceId`, `eventId`. */
export const identifier: FieldRule<string> = (field, value) =>
  typeof value === 'string' && IDENTIFIER.test(value)
    ? valid(value)
    : invalid(`${field} must be 1 to 64 characters from A-Z a-z 0-9 . _ -.`);

/** `measuredAt`: ISO-8601 with `Z` or a numeric offset, truncated to microseconds. */
export const isoInstant: FieldRule<Instant> = (field, value) => {
  const instant = typeof value === 'string' ? parseInstant(value) : undefined;
  return instant === undefined
    ? invalid(`${field} must be an ISO-8601 date-time with Z or a numeric offset.`)
    : valid(instant);
};

/**
 * `powerWatts`: a JSON integer from 0 to 1,000,000,000,000; no fractions, no
 * strings. The number is judged on its literal as sent (X-3), so a fraction
 * that JSON parsing rounds to a whole double (`4000.0000000000001`, `1e-400`)
 * is refused, and an accepted value is exact. A number without a literal (not
 * parsed from a body) is judged on its own decimal text.
 */
export const powerWatts: FieldRule<bigint> = (field, value, literal) => {
  const watts =
    typeof value === 'number' ? wholeNumberUpTo(literal ?? String(value), BigInt(MAX_POWER_WATTS)) : undefined;
  return watts === undefined
    ? invalid(`${field} must be a whole number of watts from 0 to ${MAX_POWER_WATTS}.`)
    : valid(watts);
};

/**
 * Whether an HTTP/1.1 request lacks the Host header it must carry (RFC 9112
 * §3.2: 400 for a request without one). An empty Host is allowed there, and
 * HTTP/1.0 needs none: the rule Node.js applies, which the app now applies
 * itself so the refusal has the one error shape (X-2).
 */
export function lacksRequiredHost(httpVersion: string, host: string | undefined): boolean {
  return httpVersion === '1.1' && host === undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Applies the rules to the fields of a JSON object, in the order the rules are
 * given, and reports the first field that breaks its rule. A missing or null
 * field is reported as required. Fields without a rule are ignored.
 */
export function validateFields<S extends Record<string, FieldRule<unknown>>>(
  input: unknown,
  rules: S,
): Validated<ValidatedFields<S>> {
  if (!isRecord(input)) {
    return invalid('The request body must be a JSON object.');
  }
  const output: Record<string, unknown> = {};
  for (const [field, rule] of Object.entries(rules)) {
    const value = Object.hasOwn(input, field) ? input[field] : undefined;
    if (value === undefined || value === null) {
      return invalid(`${field} is required.`);
    }
    const result = rule(field, value, numberLiteral(input, field));
    if (!result.ok) {
      return result;
    }
    output[field] = result.value;
  }
  return valid(output as ValidatedFields<S>);
}

/** The value of a validation, or 400 INVALID_REQUEST with its message. */
export function requireValid<T>(result: Validated<T>): T {
  if (!result.ok) {
    throw new AppError('INVALID_REQUEST', result.message);
  }
  return result.value;
}
