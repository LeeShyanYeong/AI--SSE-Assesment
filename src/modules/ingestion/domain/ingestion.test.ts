import { describe, expect, it } from 'vitest';
import {
  decideIngestion,
  duplicateDifferences,
  isFutureMeasurement,
  type IngestionFacts,
} from './ingestion.js';

const SECOND = 1_000_000n;
const NOW = 1_768_471_740_000_000n; // 2026-01-15T10:09:00Z
const SKEW = 30n * SECOND;

const accepted: IngestionFacts = {
  sourceKnown: true,
  insideWindow: true,
  measuredAt: NOW - 60n * SECOND,
  now: NOW,
  maxFutureSkew: SKEW,
};

describe('isFutureMeasurement: measured_at <= now + 30 s is allowed (K-4.4)', () => {
  it('allows a measurement in the past and at the server time', () => {
    expect(isFutureMeasurement(NOW - SECOND, NOW, SKEW)).toBe(false);
    expect(isFutureMeasurement(NOW, NOW, SKEW)).toBe(false);
  });

  it('allows one microsecond less than the skew ahead', () => {
    expect(isFutureMeasurement(NOW + SKEW - 1n, NOW, SKEW)).toBe(false);
  });

  it('allows exactly the skew ahead', () => {
    expect(isFutureMeasurement(NOW + SKEW, NOW, SKEW)).toBe(false);
  });

  it('refuses one microsecond more than the skew ahead', () => {
    expect(isFutureMeasurement(NOW + SKEW + 1n, NOW, SKEW)).toBe(true);
  });

  it('adds the skew to now, not subtracts it', () => {
    expect(isFutureMeasurement(NOW + 10n * SECOND, NOW, SKEW)).toBe(false);
    expect(isFutureMeasurement(NOW - SKEW + 1n, NOW, SKEW)).toBe(false);
  });

  it('with zero skew allows now and refuses one microsecond later', () => {
    expect(isFutureMeasurement(NOW, NOW, 0n)).toBe(false);
    expect(isFutureMeasurement(NOW + 1n, NOW, 0n)).toBe(true);
  });
});

describe('decideIngestion (Flow B, checks in the order of the diagram)', () => {
  it('accepts a reading of a known source inside its window and not in the future', () => {
    expect(decideIngestion(accepted)).toEqual({ ok: true });
  });

  it('accepts a reading measured exactly the skew ahead of the server', () => {
    expect(decideIngestion({ ...accepted, measuredAt: NOW + SKEW })).toEqual({ ok: true });
  });

  it('refuses an unknown source with UNKNOWN_SOURCE', () => {
    expect(decideIngestion({ ...accepted, sourceKnown: false })).toEqual({
      ok: false,
      refusal: 'UNKNOWN_SOURCE',
    });
  });

  it('refuses a reading outside the window with OUTSIDE_ASSIGNMENT_WINDOW', () => {
    expect(decideIngestion({ ...accepted, insideWindow: false })).toEqual({
      ok: false,
      refusal: 'OUTSIDE_ASSIGNMENT_WINDOW',
    });
  });

  it('refuses a reading measured more than the skew ahead with FUTURE_MEASUREMENT', () => {
    expect(decideIngestion({ ...accepted, measuredAt: NOW + SKEW + 1n })).toEqual({
      ok: false,
      refusal: 'FUTURE_MEASUREMENT',
    });
  });

  it('reports UNKNOWN_SOURCE first when every rule is broken', () => {
    expect(
      decideIngestion({ ...accepted, sourceKnown: false, insideWindow: false, measuredAt: NOW + SKEW + 1n }),
    ).toEqual({ ok: false, refusal: 'UNKNOWN_SOURCE' });
  });

  it('reports UNKNOWN_SOURCE before OUTSIDE_ASSIGNMENT_WINDOW', () => {
    expect(decideIngestion({ ...accepted, sourceKnown: false, insideWindow: false })).toEqual({
      ok: false,
      refusal: 'UNKNOWN_SOURCE',
    });
  });

  it('reports UNKNOWN_SOURCE before FUTURE_MEASUREMENT', () => {
    expect(decideIngestion({ ...accepted, sourceKnown: false, measuredAt: NOW + SKEW + 1n })).toEqual({
      ok: false,
      refusal: 'UNKNOWN_SOURCE',
    });
  });

  it('reports OUTSIDE_ASSIGNMENT_WINDOW before FUTURE_MEASUREMENT', () => {
    expect(decideIngestion({ ...accepted, insideWindow: false, measuredAt: NOW + SKEW + 1n })).toEqual({
      ok: false,
      refusal: 'OUTSIDE_ASSIGNMENT_WINDOW',
    });
  });

  it('uses the given skew, not a fixed one', () => {
    expect(decideIngestion({ ...accepted, measuredAt: NOW + SECOND, maxFutureSkew: 0n })).toEqual({
      ok: false,
      refusal: 'FUTURE_MEASUREMENT',
    });
  });
});

describe('duplicateDifferences (K-4.2: first write wins, the difference is logged)', () => {
  const stored = { measuredAt: NOW, powerWatts: 40_000n };

  it('is empty when the duplicate carries the same payload', () => {
    expect(duplicateDifferences(stored, { measuredAt: NOW, powerWatts: 40_000n })).toEqual([]);
  });

  it('names powerWatts when only the power differs', () => {
    expect(duplicateDifferences(stored, { measuredAt: NOW, powerWatts: 99_000n })).toEqual(['powerWatts']);
  });

  it('names measuredAt when only the time differs, even by one microsecond', () => {
    expect(duplicateDifferences(stored, { measuredAt: NOW + 1n, powerWatts: 40_000n })).toEqual(['measuredAt']);
  });

  it('names both, measuredAt first, when both differ', () => {
    expect(duplicateDifferences(stored, { measuredAt: NOW - 1n, powerWatts: 0n })).toEqual([
      'measuredAt',
      'powerWatts',
    ]);
  });
});
