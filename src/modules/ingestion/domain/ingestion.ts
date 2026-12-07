/**
 * The ingestion decision of blueprint Flow B. Pure: plain values in, a
 * decision out; no I/O, no clock.
 */
import type { Duration, Instant } from '../../../platform/time/index.js';

/** The 422 codes of Flow B, in the order the diagram checks them. */
export type IngestionRefusal = 'UNKNOWN_SOURCE' | 'OUTSIDE_ASSIGNMENT_WINDOW' | 'FUTURE_MEASUREMENT';

/** What the caller found out before deciding: the locked assignment and the clock. */
export interface IngestionFacts {
  /** Whether the source has an assignment at all (ever assigned). */
  readonly sourceKnown: boolean;
  /** Whether that assignment's window holds `measuredAt` (asset management's K-1 rule). */
  readonly insideWindow: boolean;
  readonly measuredAt: Instant;
  /** Server time, read after the assignment row is locked. */
  readonly now: Instant;
  /** Largest allowed lead of `measuredAt` over `now` (MAX_FUTURE_SKEW, 30 s). */
  readonly maxFutureSkew: Duration;
}

export type IngestionDecision =
  | { readonly ok: true }
  | { readonly ok: false; readonly refusal: IngestionRefusal };

/** A reading measured more than the skew tolerance after server time (K-4.4). */
export function isFutureMeasurement(measuredAt: Instant, now: Instant, maxFutureSkew: Duration): boolean {
  return measuredAt > now + maxFutureSkew;
}

/**
 * Flow B, in the order of its diagram (contract 8): unknown source, then
 * outside the assignment window, then measured too far in the future. The
 * first broken rule decides the code.
 */
export function decideIngestion(facts: IngestionFacts): IngestionDecision {
  if (!facts.sourceKnown) {
    return { ok: false, refusal: 'UNKNOWN_SOURCE' };
  }
  if (!facts.insideWindow) {
    return { ok: false, refusal: 'OUTSIDE_ASSIGNMENT_WINDOW' };
  }
  if (isFutureMeasurement(facts.measuredAt, facts.now, facts.maxFutureSkew)) {
    return { ok: false, refusal: 'FUTURE_MEASUREMENT' };
  }
  return { ok: true };
}

/** The payload fields of a reading that a duplicate may carry differently. */
export interface ReadingPayload {
  readonly measuredAt: Instant;
  readonly powerWatts: bigint;
}

/**
 * The fields in which a duplicate differs from the stored reading (K-4.2:
 * first write wins, the difference is logged). Empty when they match.
 */
export function duplicateDifferences(stored: ReadingPayload, incoming: ReadingPayload): string[] {
  const differences: string[] = [];
  if (stored.measuredAt !== incoming.measuredAt) {
    differences.push('measuredAt');
  }
  if (stored.powerWatts !== incoming.powerWatts) {
    differences.push('powerWatts');
  }
  return differences;
}
