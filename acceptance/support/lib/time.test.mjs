import { describe, expect, it } from 'vitest';
import { clockText, fixtureInstant, fixtureMicros, fixtureSeconds, parseInstant, sameInstant } from './time.mjs';

describe('fixture-day times', () => {
  it('turns HH:MM and HH:MM:SS into full UTC instants on 2026-01-15', () => {
    expect(fixtureInstant('10:08')).toBe('2026-01-15T10:08:00Z');
    expect(fixtureInstant('10:13:01')).toBe('2026-01-15T10:13:01Z');
    expect(fixtureInstant('00:00')).toBe('2026-01-15T00:00:00Z');
    expect(fixtureInstant('23:59:59')).toBe('2026-01-15T23:59:59Z');
  });

  it('refuses anything else', () => {
    for (const bad of ['10', '10:8', '1008', '24:00', '10:60', '10:00:60', '10:08Z', '']) {
      expect(() => fixtureSeconds(bad)).toThrow();
    }
  });

  it('formats seconds of the day and refuses values outside it', () => {
    expect(clockText(fixtureSeconds('10:26:41'))).toBe('10:26:41');
    expect(clockText(0)).toBe('00:00:00');
    expect(() => clockText(-1)).toThrow();
    expect(() => clockText(86_400)).toThrow();
    expect(() => clockText(1.5)).toThrow();
  });
});

describe('parseInstant', () => {
  it('parses UTC instants to microseconds since the epoch', () => {
    expect(parseInstant('1970-01-01T00:00:00Z')).toBe(0n);
    expect(parseInstant('1970-01-01T00:00:01.000001Z')).toBe(1_000_001n);
    expect(parseInstant('1970-01-01T00:00:00.5Z')).toBe(500_000n);
  });

  it('compares instants, not strings: a fraction of zero is the same instant', () => {
    expect(parseInstant('2026-01-15T10:08:00.000Z')).toBe(parseInstant('2026-01-15T10:08:00Z'));
    expect(sameInstant('2026-01-15T10:08:00.000000Z', '10:08')).toBe(true);
    expect(sameInstant('2026-01-15T10:08:00.000001Z', '10:08')).toBe(false);
  });

  it('accepts an offset only when asked (response values must end in Z)', () => {
    expect(parseInstant('2026-01-15T18:08:00+08:00')).toBeUndefined();
    expect(parseInstant('2026-01-15T18:08:00+08:00', { utcOnly: false })).toBe(fixtureMicros('10:08'));
    expect(parseInstant('2026-01-15T05:08:00-05:00', { utcOnly: false })).toBe(fixtureMicros('10:08'));
    expect(sameInstant('2026-01-15T18:08:00+08:00', '10:08')).toBe(false);
  });

  it('refuses malformed or impossible instants', () => {
    for (const bad of [
      '2026-01-15T10:08:00',
      '2026-01-15 10:08:00Z',
      '2026-01-15T10:08:00.1234567Z',
      '2026-02-29T00:00:00Z',
      '2026-13-01T00:00:00Z',
      '2026-00-01T00:00:00Z',
      '2026-01-00T00:00:00Z',
      '2026-01-15T24:00:00Z',
      '2026-01-15T10:60:00Z',
      '2026-01-15T10:08:60Z',
      '2026-01-15T10:08:00+24:00',
      '2026-01-15T10:08:00+08:60',
      null,
      42,
    ]) {
      expect(parseInstant(bad, { utcOnly: false }), String(bad)).toBeUndefined();
    }
    expect(parseInstant('2024-02-29T00:00:00Z')).toBeDefined();
    expect(parseInstant('2000-02-29T00:00:00Z')).toBeDefined();
    expect(parseInstant('1900-02-29T00:00:00Z')).toBeUndefined();
  });
});
