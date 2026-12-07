/**
 * Microsecond-safe instants (blueprint K-4.8, NFR-1, ADR-011).
 *
 * An instant is a count of microseconds since 1970-01-01T00:00:00Z held in a
 * bigint. Instants never pass through JavaScript `Date`, which keeps only
 * milliseconds. Every parse truncates to the microsecond, the precision
 * PostgreSQL stores, so the value checked in memory is the value on disk.
 */
export type Instant = bigint;

/** A length of time in microseconds. */
export type Duration = bigint;

export const MICROS_PER_MILLISECOND = 1_000n;
export const MICROS_PER_SECOND = 1_000_000n;
export const MICROS_PER_MINUTE = 60n * MICROS_PER_SECOND;
export const MICROS_PER_HOUR = 60n * MICROS_PER_MINUTE;
export const MICROS_PER_DAY = 24n * MICROS_PER_HOUR;

/** 0001-01-01T00:00:00Z, the earliest instant accepted or formatted. */
export const MIN_INSTANT: Instant = -62_135_596_800n * MICROS_PER_SECOND;
/** 9999-12-31T23:59:59.999999Z, the latest instant accepted or formatted. */
export const MAX_INSTANT: Instant = 253_402_300_800n * MICROS_PER_SECOND - 1n;

/** ISO-8601 input: date, `T`, time, optional fraction, then `Z` or `±hh:mm`. */
const INPUT_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(?:Z|([+-])(\d{2}):(\d{2}))$/;

/** PostgreSQL `timestamptz` text in a session whose time zone is UTC. */
const DATABASE_PATTERN = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?\+00$/;

const DURATION_PATTERN = /^PT(?=\d)(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)(?:\.(\d+))?S)?$/;

interface CivilDate {
  readonly year: number;
  readonly month: number;
  readonly day: number;
}

/** Days from 1970-01-01 to a proleptic Gregorian date (H. Hinnant's algorithm). */
function daysFromCivil({ year, month, day }: CivilDate): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yearOfEra = y - era * 400;
  const shiftedMonth = month > 2 ? month - 3 : month + 9;
  const dayOfYear = Math.floor((153 * shiftedMonth + 2) / 5) + day - 1;
  const dayOfEra =
    yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * 146_097 + dayOfEra - 719_468;
}

/** The proleptic Gregorian date of a day count from 1970-01-01. */
function civilFromDays(days: number): CivilDate {
  const z = days + 719_468;
  const era = Math.floor(z / 146_097);
  const dayOfEra = z - era * 146_097;
  const yearOfEra = Math.floor(
    (dayOfEra -
      Math.floor(dayOfEra / 1_460) +
      Math.floor(dayOfEra / 36_524) -
      Math.floor(dayOfEra / 146_096)) /
      365,
  );
  const dayOfYear =
    dayOfEra - (365 * yearOfEra + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100));
  const shiftedMonth = Math.floor((5 * dayOfYear + 2) / 153);
  const day = dayOfYear - Math.floor((153 * shiftedMonth + 2) / 5) + 1;
  const month = shiftedMonth < 10 ? shiftedMonth + 3 : shiftedMonth - 9;
  const year = yearOfEra + era * 400 + (month <= 2 ? 1 : 0);
  return { year, month, day };
}

/** Fraction digits truncated (never rounded) to whole microseconds. */
function fractionToMicros(digits: string | undefined): bigint {
  return BigInt(`${digits ?? ''}000000`.slice(0, 6));
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, '0');
}

/** `YYYY-MM-DD` of a date. */
function formatDate({ year, month, day }: CivilDate): string {
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`;
}

function floorDiv(a: bigint, b: bigint): bigint {
  const quotient = a / b;
  return a % b < 0n ? quotient - 1n : quotient;
}

function inRange(instant: Instant): Instant | undefined {
  return instant >= MIN_INSTANT && instant <= MAX_INSTANT ? instant : undefined;
}

/**
 * Builds an instant from the capture groups of INPUT_PATTERN or
 * DATABASE_PATTERN. Returns undefined for a date or time that does not exist.
 */
function instantFromGroups(groups: readonly (string | undefined)[]): Instant | undefined {
  const [, y, mo, d, h, mi, s, fraction, sign, offsetHours, offsetMinutes] = groups;
  const days = daysFromCivil({ year: Number(y), month: Number(mo), day: Number(d) });
  const hour = Number(h);
  const minute = Number(mi);
  const second = Number(s);
  const offsetH = Number(offsetHours ?? 0);
  const offsetM = Number(offsetMinutes ?? 0);
  // A date exists exactly when its day count maps back to the same text:
  // month 13, day 00 or 30 February all land on another date.
  const valid =
    formatDate(civilFromDays(days)) === [y, mo, d].join('-') &&
    hour <= 23 &&
    minute <= 59 &&
    second <= 59 &&
    offsetH <= 23 &&
    offsetM <= 59;
  if (!valid) {
    return undefined;
  }
  const local =
    BigInt(days) * MICROS_PER_DAY +
    BigInt(hour) * MICROS_PER_HOUR +
    BigInt(minute) * MICROS_PER_MINUTE +
    BigInt(second) * MICROS_PER_SECOND +
    fractionToMicros(fraction);
  const offset = BigInt(offsetH) * MICROS_PER_HOUR + BigInt(offsetM) * MICROS_PER_MINUTE;
  return inRange(sign === '-' ? local + offset : local - offset);
}

/**
 * Parses an ISO-8601 date-time that carries `Z` or a numeric offset `±hh:mm`
 * (blueprint §8.2). A value without an offset, a malformed value or a date
 * that does not exist returns undefined. Fractions finer than a microsecond
 * are truncated.
 */
export function parseInstant(text: string): Instant | undefined {
  const match = INPUT_PATTERN.exec(text);
  return match ? instantFromGroups(match) : undefined;
}

/**
 * Parses a `timestamptz` value as PostgreSQL prints it in a UTC session
 * (`2026-01-15 10:08:00.5+00`). Any other text means the connection is
 * misconfigured, so it throws.
 */
export function parseDatabaseInstant(text: string): Instant {
  const match = DATABASE_PATTERN.exec(text);
  const instant = match ? instantFromGroups(match) : undefined;
  if (instant === undefined) {
    throw new Error(`Unexpected timestamptz text from the database: "${text}"`);
  }
  return instant;
}


/**
 * Formats an instant as ISO-8601 in UTC ending in `Z` (blueprint §8): no
 * fraction when it is zero, otherwise up to six digits without trailing zeros.
 */
export function formatInstant(instant: Instant): string {
  if (inRange(instant) === undefined) {
    throw new RangeError(`Instant out of range: ${instant}`);
  }
  const days = floorDiv(instant, MICROS_PER_DAY);
  const ofDay = instant - days * MICROS_PER_DAY;
  const date = formatDate(civilFromDays(Number(days)));
  const hour = Number(ofDay / MICROS_PER_HOUR);
  const minute = Number((ofDay % MICROS_PER_HOUR) / MICROS_PER_MINUTE);
  const second = Number((ofDay % MICROS_PER_MINUTE) / MICROS_PER_SECOND);
  const micros = Number(ofDay % MICROS_PER_SECOND);
  const fraction = micros === 0 ? '' : `.${pad(micros, 6).replace(/0+$/, '')}`;
  return `${date}T${pad(hour, 2)}:${pad(minute, 2)}:${pad(second, 2)}${fraction}Z`;
}

/** The instant of a whole number of milliseconds since the epoch. */
export function fromEpochMilliseconds(milliseconds: number): Instant {
  return BigInt(Math.trunc(milliseconds)) * MICROS_PER_MILLISECOND;
}

/** Truncates nanoseconds since the epoch to a microsecond instant (toward the past). */
export function fromEpochNanoseconds(nanoseconds: bigint): Instant {
  return floorDiv(nanoseconds, 1_000n);
}

/**
 * Parses an ISO-8601 time duration such as `PT5M` or `PT30S` (blueprint §9.3)
 * into microseconds. Fractions of a second finer than a microsecond are
 * truncated. Returns undefined for anything else.
 */
export function parseDuration(text: string): Duration | undefined {
  const match = DURATION_PATTERN.exec(text);
  if (!match) {
    return undefined;
  }
  const [, hours, minutes, seconds, fraction] = match;
  return (
    BigInt(hours ?? 0) * MICROS_PER_HOUR +
    BigInt(minutes ?? 0) * MICROS_PER_MINUTE +
    BigInt(seconds ?? 0) * MICROS_PER_SECOND +
    fractionToMicros(fraction)
  );
}
