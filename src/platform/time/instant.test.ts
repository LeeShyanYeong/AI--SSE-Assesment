import { describe, expect, it } from 'vitest';
import {
  MAX_INSTANT,
  MICROS_PER_DAY,
  MICROS_PER_HOUR,
  MICROS_PER_MILLISECOND,
  MICROS_PER_MINUTE,
  MICROS_PER_SECOND,
  MIN_INSTANT,
  formatInstant,
  fromEpochMilliseconds,
  fromEpochNanoseconds,
  parseDatabaseInstant,
  parseDuration,
  parseInstant,
} from './index.js';

/** Test oracle only: Date.UTC builds the expected value; the code under test never uses Date. */
function utc(
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  micros = 0,
): bigint {
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, 0);
  return BigInt(date.getTime()) * 1000n + BigInt(micros);
}

const T1008 = utc(2026, 1, 15, 10, 8);

describe('unit constants', () => {
  it('count microseconds', () => {
    expect(MICROS_PER_MILLISECOND).toBe(1_000n);
    expect(MICROS_PER_SECOND).toBe(1_000_000n);
    expect(MICROS_PER_MINUTE).toBe(60_000_000n);
    expect(MICROS_PER_HOUR).toBe(3_600_000_000n);
    expect(MICROS_PER_DAY).toBe(86_400_000_000n);
  });

  it('bound the supported range to years 0001 to 9999', () => {
    expect(MIN_INSTANT).toBe(utc(1, 1, 1));
    expect(MAX_INSTANT).toBe(utc(9999, 12, 31, 23, 59, 59, 999_999));
  });
});

describe('parseInstant', () => {
  it('parses a UTC instant ending in Z', () => {
    expect(parseInstant('2026-01-15T10:08:00Z')).toBe(T1008);
  });

  it('parses the epoch', () => {
    expect(parseInstant('1970-01-01T00:00:00Z')).toBe(0n);
  });

  it('normalises a positive offset to the same instant', () => {
    expect(parseInstant('2026-01-15T18:08:00+08:00')).toBe(T1008);
  });

  it('normalises a negative offset to the same instant', () => {
    expect(parseInstant('2026-01-15T04:38:00-05:30')).toBe(T1008);
  });

  it('treats +00:00 and -00:00 as UTC', () => {
    expect(parseInstant('2026-01-15T10:08:00+00:00')).toBe(T1008);
    expect(parseInstant('2026-01-15T10:08:00-00:00')).toBe(T1008);
  });

  it('accepts an offset that crosses midnight', () => {
    expect(parseInstant('2026-01-16T00:08:00+14:00')).toBe(T1008);
    expect(parseInstant('2026-01-14T23:08:00-11:00')).toBe(T1008);
  });

  it('reads every time component', () => {
    expect(parseInstant('2026-01-15T23:59:58Z')).toBe(utc(2026, 1, 15, 23, 59, 58));
    expect(parseInstant('2026-12-31T01:02:03Z')).toBe(utc(2026, 12, 31, 1, 2, 3));
  });

  describe('fractions', () => {
    it('reads one digit as tenths', () => {
      expect(parseInstant('2026-01-15T10:08:00.5Z')).toBe(T1008 + 500_000n);
    });

    it('reads six digits exactly', () => {
      expect(parseInstant('2026-01-15T10:08:00.123456Z')).toBe(T1008 + 123_456n);
    });

    it('reads the smallest microsecond', () => {
      expect(parseInstant('2026-01-15T10:08:00.000001Z')).toBe(T1008 + 1n);
    });

    it('truncates a seventh digit instead of rounding', () => {
      expect(parseInstant('2026-01-15T10:08:00.1234567Z')).toBe(T1008 + 123_456n);
      expect(parseInstant('2026-01-15T10:08:00.9999999Z')).toBe(T1008 + 999_999n);
    });

    it('drops a sub-microsecond fraction entirely', () => {
      expect(parseInstant('2026-01-15T10:08:00.0000009Z')).toBe(T1008);
    });

    it('applies the fraction before the offset', () => {
      expect(parseInstant('2026-01-15T18:08:00.25+08:00')).toBe(T1008 + 250_000n);
    });

    it('rejects a dot without digits', () => {
      expect(parseInstant('2026-01-15T10:08:00.Z')).toBeUndefined();
    });
  });

  describe('rejects text that is not an ISO-8601 date-time with an offset', () => {
    it.each([
      ['no offset', '2026-01-15T10:08:00'],
      ['no offset, with fraction', '2026-01-15T10:08:00.5'],
      ['lower-case z', '2026-01-15T10:08:00z'],
      ['offset without colon', '2026-01-15T10:08:00+0800'],
      ['offset hours only', '2026-01-15T10:08:00+08'],
      ['offset with one-digit hour', '2026-01-15T10:08:00+8:00'],
      ['offset with three-digit minutes', '2026-01-15T10:08:00+08:000'],
      ['space separator', '2026-01-15 10:08:00Z'],
      ['lower-case t', '2026-01-15t10:08:00Z'],
      ['date only', '2026-01-15'],
      ['no seconds', '2026-01-15T10:08Z'],
      ['empty', ''],
      ['leading space', ' 2026-01-15T10:08:00Z'],
      ['trailing space', '2026-01-15T10:08:00Z '],
      ['trailing text', '2026-01-15T10:08:00Zjunk'],
      ['leading text', 'x2026-01-15T10:08:00Z'],
      ['five-digit year', '12026-01-15T10:08:00Z'],
      ['three-digit year', '026-01-15T10:08:00Z'],
      ['one-digit month', '2026-1-15T10:08:00Z'],
      ['three-digit day', '2026-01-015T10:08:00Z'],
      ['one-digit hour', '2026-01-15T1:08:00Z'],
      ['one-digit minute', '2026-01-15T10:8:00Z'],
      ['one-digit second', '2026-01-15T10:08:0Z'],
      ['letters in the date', '2026-0a-15T10:08:00Z'],
      ['letters in the fraction', '2026-01-15T10:08:00.5aZ'],
      ['slashes', '2026/01/15T10:08:00Z'],
      ['offset sign missing', '2026-01-15T10:08:0008:00'],
      ['Z and an offset', '2026-01-15T10:08:00Z+08:00'],
    ])('%s: %s', (_label, text) => {
      expect(parseInstant(text)).toBeUndefined();
    });
  });

  describe('rejects dates and times that do not exist', () => {
    it.each([
      ['month 00', '2026-00-15T10:08:00Z'],
      ['month 13', '2026-13-15T10:08:00Z'],
      ['day 00', '2026-01-00T10:08:00Z'],
      ['day 32', '2026-01-32T10:08:00Z'],
      ['31 April', '2026-04-31T10:08:00Z'],
      ['30 February', '2024-02-30T10:08:00Z'],
      ['29 February, common year', '2023-02-29T10:08:00Z'],
      ['29 February, century not divisible by 400', '1900-02-29T10:08:00Z'],
      ['hour 24', '2026-01-15T24:00:00Z'],
      ['minute 60', '2026-01-15T10:60:00Z'],
      ['second 60', '2026-01-15T10:08:60Z'],
      ['offset hour 24', '2026-01-15T10:08:00+24:00'],
      ['offset minute 60', '2026-01-15T10:08:00+08:60'],
    ])('%s: %s', (_label, text) => {
      expect(parseInstant(text)).toBeUndefined();
    });
  });

  describe('accepts the last valid value of every field', () => {
    it.each([
      ['month 12', '2026-12-15T10:08:00Z', utc(2026, 12, 15, 10, 8)],
      ['month 01', '2026-01-15T10:08:00Z', T1008],
      ['day 01', '2026-01-01T10:08:00Z', utc(2026, 1, 1, 10, 8)],
      ['day 31', '2026-01-31T10:08:00Z', utc(2026, 1, 31, 10, 8)],
      ['30 April', '2026-04-30T10:08:00Z', utc(2026, 4, 30, 10, 8)],
      ['29 February, leap year', '2024-02-29T10:08:00Z', utc(2024, 2, 29, 10, 8)],
      ['29 February, century divisible by 400', '2000-02-29T10:08:00Z', utc(2000, 2, 29, 10, 8)],
      ['28 February, common year', '2023-02-28T10:08:00Z', utc(2023, 2, 28, 10, 8)],
      ['1 March after a leap day', '2024-03-01T00:00:00Z', utc(2024, 3, 1)],
      ['hour 23', '2026-01-15T23:00:00Z', utc(2026, 1, 15, 23)],
      ['minute 59', '2026-01-15T10:59:00Z', utc(2026, 1, 15, 10, 59)],
      ['second 59', '2026-01-15T10:08:59Z', utc(2026, 1, 15, 10, 8, 59)],
      ['offset hour 23', '2026-01-15T10:08:00+23:00', T1008 - 23n * MICROS_PER_HOUR],
      ['offset minute 59', '2026-01-15T10:08:00+00:59', T1008 - 59n * MICROS_PER_MINUTE],
    ])('%s: %s', (_label, text, expected) => {
      expect(parseInstant(text)).toBe(expected);
    });
  });

  describe('range', () => {
    it('accepts the first instant of year 0001', () => {
      expect(parseInstant('0001-01-01T00:00:00Z')).toBe(MIN_INSTANT);
    });

    it('rejects one microsecond before year 0001', () => {
      expect(parseInstant('0000-12-31T23:59:59.999999Z')).toBeUndefined();
    });

    it('rejects an offset that moves year 0001 earlier', () => {
      expect(parseInstant('0001-01-01T00:00:00+00:01')).toBeUndefined();
    });

    it('accepts the last instant of year 9999', () => {
      expect(parseInstant('9999-12-31T23:59:59.999999Z')).toBe(MAX_INSTANT);
    });

    it('rejects an offset that moves past year 9999', () => {
      expect(parseInstant('9999-12-31T23:59:59.999999-00:01')).toBeUndefined();
    });
  });
});

describe('parseDatabaseInstant', () => {
  it('parses timestamptz text of a UTC session', () => {
    expect(parseDatabaseInstant('2026-01-15 10:08:00+00')).toBe(T1008);
  });

  it('parses a fraction', () => {
    expect(parseDatabaseInstant('2026-01-15 10:08:00.5+00')).toBe(T1008 + 500_000n);
    expect(parseDatabaseInstant('2026-01-15 10:08:00.000001+00')).toBe(T1008 + 1n);
  });

  it.each([
    ['ISO text', '2026-01-15T10:08:00Z'],
    ['a non-UTC session', '2026-01-15 18:08:00+08'],
    ['an offset with minutes', '2026-01-15 10:08:00+00:00'],
    ['no offset', '2026-01-15 10:08:00'],
    ['a date that does not exist', '2026-02-30 10:08:00+00'],
    ['trailing text', '2026-01-15 10:08:00+00 '],
    ['leading text', ' 2026-01-15 10:08:00+00'],
  ])('throws on %s', (_label, text) => {
    expect(() => parseDatabaseInstant(text)).toThrow(
      `Unexpected timestamptz text from the database: "${text}"`,
    );
  });
});

describe('formatInstant', () => {
  it('formats a whole second without a fraction', () => {
    expect(formatInstant(T1008)).toBe('2026-01-15T10:08:00Z');
  });

  it('formats the epoch', () => {
    expect(formatInstant(0n)).toBe('1970-01-01T00:00:00Z');
  });

  it('trims trailing zeros of the fraction', () => {
    expect(formatInstant(T1008 + 500_000n)).toBe('2026-01-15T10:08:00.5Z');
    expect(formatInstant(T1008 + 123_450n)).toBe('2026-01-15T10:08:00.12345Z');
    expect(formatInstant(T1008 + 100_000n)).toBe('2026-01-15T10:08:00.1Z');
  });

  it('keeps leading zeros of the fraction', () => {
    expect(formatInstant(T1008 + 1n)).toBe('2026-01-15T10:08:00.000001Z');
    expect(formatInstant(T1008 + 10n)).toBe('2026-01-15T10:08:00.00001Z');
  });

  it('formats every field', () => {
    expect(formatInstant(utc(2024, 2, 29, 23, 59, 58, 999_999))).toBe(
      '2024-02-29T23:59:58.999999Z',
    );
    expect(formatInstant(utc(2026, 12, 31, 1, 2, 3))).toBe('2026-12-31T01:02:03Z');
  });

  it('formats instants before the epoch', () => {
    expect(formatInstant(-1n)).toBe('1969-12-31T23:59:59.999999Z');
    expect(formatInstant(-MICROS_PER_DAY)).toBe('1969-12-31T00:00:00Z');
    expect(formatInstant(-MICROS_PER_DAY - 1n)).toBe('1969-12-30T23:59:59.999999Z');
  });

  it('formats both ends of the range', () => {
    expect(formatInstant(MIN_INSTANT)).toBe('0001-01-01T00:00:00Z');
    expect(formatInstant(MAX_INSTANT)).toBe('9999-12-31T23:59:59.999999Z');
  });

  it('refuses instants outside the range', () => {
    expect(() => formatInstant(MIN_INSTANT - 1n)).toThrow(
      `Instant out of range: ${MIN_INSTANT - 1n}`,
    );
    expect(() => formatInstant(MAX_INSTANT + 1n)).toThrow(RangeError);
  });

  it('agrees with an independent calendar and round-trips through parseInstant', () => {
    const firstDay = Number(MIN_INSTANT / MICROS_PER_DAY);
    const lastDay = Number(MAX_INSTANT / MICROS_PER_DAY);
    const days: number[] = [];
    for (let day = firstDay; day <= lastDay; day += 61) {
      days.push(day);
    }
    // Every day around the boundaries of the 4-, 100- and 400-year cycles.
    for (const year of [1600, 1700, 1900, 1969, 1970, 2000, 2023, 2024, 2100, 2400]) {
      const start = Number(utc(year, 1, 1) / MICROS_PER_DAY) - 3;
      for (let day = start; day < start + 370; day += 1) {
        days.push(day);
      }
    }
    // Compare with plain === and assert once at the end: about 127,000 separate expect()
    // calls made this test slow enough to exceed Vitest's timeout under coverage on slower
    // machines. Every day is still checked, and every mismatch is reported.
    const mismatches: string[] = [];
    for (const day of days) {
      const instant = BigInt(day) * MICROS_PER_DAY + 45_296_789_012n; // 12:34:56.789012
      const milliseconds = Number((instant - 12n) / MICROS_PER_MILLISECOND); // exact division
      const expected = new Date(milliseconds).toISOString().replace('.789Z', '.789012Z');
      const formatted = formatInstant(instant);
      if (formatted !== expected) {
        mismatches.push(`formatInstant(${instant}n) = ${formatted}, expected ${expected}`);
      }
      const parsed = parseInstant(expected);
      if (parsed !== instant) {
        mismatches.push(`parseInstant(${expected}) = ${String(parsed)}, expected ${instant}n`);
      }
    }
    expect(days.length).toBeGreaterThan(63_000);
    expect(mismatches).toEqual([]);
    // ~64,000 dates under coverage instrumentation: allow more than Vitest's 5 s default on a
    // slow or busy machine. This changes no check; it only stops a slow run reading as a failure.
  }, 30_000);
});

describe('fromEpochMilliseconds', () => {
  it('scales milliseconds to microseconds', () => {
    expect(fromEpochMilliseconds(0)).toBe(0n);
    expect(fromEpochMilliseconds(1_768_471_680_123)).toBe(1_768_471_680_123_000n);
  });

  it('drops a fractional millisecond', () => {
    expect(fromEpochMilliseconds(1.9)).toBe(1_000n);
  });
});

describe('fromEpochNanoseconds', () => {
  it('truncates to whole microseconds', () => {
    expect(fromEpochNanoseconds(1_999n)).toBe(1n);
    expect(fromEpochNanoseconds(2_000n)).toBe(2n);
    expect(fromEpochNanoseconds(999n)).toBe(0n);
  });

  it('truncates toward the past before the epoch', () => {
    expect(fromEpochNanoseconds(-1n)).toBe(-1n);
    expect(fromEpochNanoseconds(-1_000n)).toBe(-1n);
    expect(fromEpochNanoseconds(-1_001n)).toBe(-2n);
  });
});

describe('parseDuration', () => {
  it.each([
    ['PT5M', 5n * MICROS_PER_MINUTE],
    ['PT30S', 30n * MICROS_PER_SECOND],
    ['PT2H', 2n * MICROS_PER_HOUR],
    ['PT12H', 12n * MICROS_PER_HOUR],
    ['PT15M', 15n * MICROS_PER_MINUTE],
    ['PT5.25S', 5_250_000n],
    ['PT1H2M3S', MICROS_PER_HOUR + 2n * MICROS_PER_MINUTE + 3n * MICROS_PER_SECOND],
    ['PT0S', 0n],
    ['PT0.5S', 500_000n],
    ['PT1.000001S', MICROS_PER_SECOND + 1n],
    ['PT1.0000019S', MICROS_PER_SECOND + 1n],
    ['PT90M', 90n * MICROS_PER_MINUTE],
  ])('parses %s', (text, expected) => {
    expect(parseDuration(text)).toBe(expected);
  });

  it.each([
    'PT',
    'P',
    '',
    'PT5',
    '5M',
    'PT5m',
    'pt5M',
    ' PT5M',
    'PT5M ',
    'PT-5M',
    'PT1M1H',
    'P1D',
    'PT.5S',
    'PT0.S',
    'xPT5M',
  ])('rejects %j', (text) => {
    expect(parseDuration(text)).toBeUndefined();
  });
});
