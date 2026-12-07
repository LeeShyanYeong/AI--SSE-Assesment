import { describe, expect, it } from 'vitest';
import { freshnessOf, kilowattsOf } from './monitoring.js';

const MINUTE = 60_000_000n;
const WINDOW = 5n * MINUTE;
const MEASURED = 1_768_471_680_000_000n; // 2026-01-15T10:08:00Z

describe('freshnessOf (K-3: age <= 5 min is FRESH, no reading is NO_READING)', () => {
  it('is NO_READING when the active source has no reading', () => {
    expect(freshnessOf(null, MEASURED, WINDOW)).toBe('NO_READING');
  });

  it('is FRESH at the instant of measurement', () => {
    expect(freshnessOf(MEASURED, MEASURED, WINDOW)).toBe('FRESH');
  });

  it('is FRESH one microsecond before five minutes', () => {
    expect(freshnessOf(MEASURED, MEASURED + WINDOW - 1n, WINDOW)).toBe('FRESH');
  });

  it('is FRESH at exactly five minutes', () => {
    expect(freshnessOf(MEASURED, MEASURED + WINDOW, WINDOW)).toBe('FRESH');
  });

  it('is STALE one microsecond after five minutes', () => {
    expect(freshnessOf(MEASURED, MEASURED + WINDOW + 1n, WINDOW)).toBe('STALE');
  });

  it('is STALE long after, and the fixture times agree (10:13 FRESH, 10:13:01 STALE)', () => {
    expect(freshnessOf(MEASURED, MEASURED + 12n * MINUTE, WINDOW)).toBe('STALE');
    expect(freshnessOf(MEASURED, MEASURED + 5n * MINUTE, WINDOW)).toBe('FRESH');
    expect(freshnessOf(MEASURED, MEASURED + 5n * MINUTE + 1_000_000n, WINDOW)).toBe('STALE');
  });

  it('is FRESH for a reading measured slightly after now (allowed skew)', () => {
    expect(freshnessOf(MEASURED + 30_000_000n, MEASURED, WINDOW)).toBe('FRESH');
  });

  it('computes age as now minus measuredAt, not the reverse', () => {
    expect(freshnessOf(MEASURED + WINDOW + 1n, MEASURED, WINDOW)).toBe('FRESH');
  });

  it('treats a reading at the epoch (0) as a reading, not as none', () => {
    expect(freshnessOf(0n, 0n, WINDOW)).toBe('FRESH');
  });

  it('uses the given window', () => {
    expect(freshnessOf(MEASURED, MEASURED + 1n, 0n)).toBe('STALE');
    expect(freshnessOf(MEASURED, MEASURED, 0n)).toBe('FRESH');
  });
});

describe('kilowattsOf (§8.2: watts / 1000 exactly, decimal arithmetic)', () => {
  it.each([
    [0n, 0],
    [1n, 0.001],
    [10n, 0.01],
    [100n, 0.1],
    [999n, 0.999],
    [1_000n, 1],
    [10_000n, 10],
    [38_000n, 38],
    [40_000n, 40],
    [12_005n, 12.005],
    [12_050n, 12.05],
    [12_345n, 12.345],
    [99_000n, 99],
    [1_000_000_000_000n, 1_000_000_000],
    [999_999_999_999n, 999_999_999.999],
  ])('%s W is %s kW', (watts, kilowatts) => {
    expect(kilowattsOf(watts)).toBe(kilowatts);
  });

  it('serialises to the exact decimal, never a binary approximation', () => {
    expect(JSON.stringify(kilowattsOf(12_345n))).toBe('12.345');
    expect(JSON.stringify(kilowattsOf(999_999_999_999n))).toBe('999999999.999');
    expect(JSON.stringify(kilowattsOf(300n))).toBe('0.3');
    expect(JSON.stringify(kilowattsOf(40_000n))).toBe('40');
  });

  it('refuses negative power, which the database never stores', () => {
    expect(() => kilowattsOf(-1n)).toThrow(RangeError);
    expect(() => kilowattsOf(-1n)).toThrow('Power cannot be negative: -1 W');
  });
});
