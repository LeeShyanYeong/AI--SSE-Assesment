// Fixture-day times (acceptance/README.md "Conventions"): `10:08` and
// `10:13:01` are UTC on 2026-01-15. Steps send full instants and compare times
// as parsed instants (microseconds since the epoch, as a bigint), never as
// strings. No Date arithmetic below millisecond precision is used.

export const FIXTURE_DAY = '2026-01-15';

const CLOCK_TIME = /^(\d{2}):(\d{2})(?::(\d{2}))?$/;

/** Seconds since midnight of the fixture day for `HH:MM` or `HH:MM:SS`. */
export function fixtureSeconds(text) {
  const match = CLOCK_TIME.exec(String(text).trim());
  if (match === null) {
    throw new Error(`"${text}" is not a fixture-day time (HH:MM or HH:MM:SS).`);
  }
  const [hours, minutes, seconds] = [match[1], match[2], match[3] ?? '00'].map(Number);
  if (hours > 23 || minutes > 59 || seconds > 59) {
    throw new Error(`"${text}" is not a valid time of day.`);
  }
  return hours * 3600 + minutes * 60 + seconds;
}

function two(value) {
  return String(value).padStart(2, '0');
}

/** `HH:MM:SS` for seconds since midnight of the fixture day. */
export function clockText(secondsOfDay) {
  if (!Number.isInteger(secondsOfDay) || secondsOfDay < 0 || secondsOfDay >= 86_400) {
    throw new Error(`${secondsOfDay} s is outside the fixture day.`);
  }
  const hours = Math.floor(secondsOfDay / 3600);
  const minutes = Math.floor((secondsOfDay % 3600) / 60);
  return `${two(hours)}:${two(minutes)}:${two(secondsOfDay % 60)}`;
}

/** The full UTC instant of a fixture-day time: `10:08` -> `2026-01-15T10:08:00Z`. */
export function fixtureInstant(text) {
  return `${FIXTURE_DAY}T${clockText(fixtureSeconds(text))}Z`;
}

const INSTANT = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,6}))?(Z|[+-]\d{2}:\d{2})$/;

function daysInMonth(year, month) {
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][month - 1];
}

/**
 * Parses an ISO-8601 instant into microseconds since the epoch (bigint).
 * With `utcOnly` (the default, used for response values) it must end in `Z`,
 * since blueprint §8 says every time in a response is UTC ending in `Z`.
 * Returns undefined when the text is not such an instant.
 */
export function parseInstant(text, { utcOnly = true } = {}) {
  if (typeof text !== 'string') {
    return undefined;
  }
  const match = INSTANT.exec(text);
  if (match === null) {
    return undefined;
  }
  const [year, month, day, hours, minutes, seconds] = match.slice(1, 7).map(Number);
  const fraction = match[7] ?? '';
  const zone = match[8];
  if (utcOnly && zone !== 'Z') {
    return undefined;
  }
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return undefined;
  }
  if (hours > 23 || minutes > 59 || seconds > 59) {
    return undefined;
  }
  let offsetMinutes = 0;
  if (zone !== 'Z') {
    const offsetHours = Number(zone.slice(1, 3));
    const offsetMins = Number(zone.slice(4, 6));
    if (offsetHours > 23 || offsetMins > 59) {
      return undefined;
    }
    offsetMinutes = (zone.startsWith('-') ? -1 : 1) * (offsetHours * 60 + offsetMins);
  }
  // Whole seconds are exact in a millisecond Date value; the fraction is added as microseconds.
  const epochMillis = Date.UTC(year, month - 1, day, hours, minutes, seconds);
  const micros = BigInt(epochMillis) * 1000n + BigInt(fraction.padEnd(6, '0') || '0');
  return micros - BigInt(offsetMinutes) * 60_000_000n;
}

/** Microseconds of a fixture-day time (`10:08`). */
export function fixtureMicros(text) {
  const micros = parseInstant(fixtureInstant(text));
  if (micros === undefined) {
    throw new Error(`"${text}" did not convert to an instant.`);
  }
  return micros;
}

/**
 * Whether a response value is the same instant as the expected fixture-day
 * time. A response value must be a UTC instant ending in `Z`.
 */
export function sameInstant(actual, expectedFixtureTime) {
  const parsed = parseInstant(actual);
  return parsed !== undefined && parsed === fixtureMicros(expectedFixtureTime);
}
