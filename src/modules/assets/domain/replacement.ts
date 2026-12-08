/**
 * Replacement decisions (blueprint Flow D, K-1, K-4.4, ADR-003). Pure: plain
 * values in, a decision out; no I/O, no clock.
 *
 * Flow D decides in two stages because its diagram reads the clock between
 * them: the target (asset, then new source) before the active assignment is
 * locked, the instant `T` after the lock and the clock read (§5.5, contract 2).
 */
import type { Instant } from '../../../platform/time/index.js';
import type { AssignmentWindow } from './assignment.js';
import { constraintConflictOf } from './registration.js';

/** Why a replacement is refused; each is an error code of blueprint §8.3. */
export type ReplacementRefusal = 'NOT_FOUND' | 'SOURCE_IN_USE' | 'REPLACEMENT_CONFLICT';

export type ReplacementDecision =
  | { readonly ok: true }
  | { readonly ok: false; readonly refusal: ReplacementRefusal };

/** What the first checks found, with the asset row locked. */
export interface ReplacementTargetFacts {
  /** The asset exists in the caller's tenant. */
  readonly assetInTenant: boolean;
  /**
   * The new source has an active assignment, on any asset of any tenant (A-8),
   * this one included. A retired source is not in use (contract 9, ADR-003).
   */
  readonly newSourceInUse: boolean;
}

/**
 * Stage 1, in the order of the Flow D diagram: asset, then new source
 * (contract 7). A source that is active, on this asset or another, is
 * `SOURCE_IN_USE` (E-19); a retired source is accepted (E-28).
 */
export function decideReplacementTarget(facts: ReplacementTargetFacts): ReplacementDecision {
  if (!facts.assetInTenant) {
    return { ok: false, refusal: 'NOT_FOUND' };
  }
  if (facts.newSourceInUse) {
    return { ok: false, refusal: 'SOURCE_IN_USE' };
  }
  return { ok: true };
}

/** What the second check needs, with the active assignment locked and `T` read. */
export interface ReplacementInstantFacts {
  /** Start of the active window. */
  readonly activeValidFrom: Instant;
  /** `T`: the clock, read after both locks (contract 2). */
  readonly replacedAt: Instant;
  /** The newest `measured_at` the old source holds for this assignment; null when it holds none. */
  readonly newestOldMeasuredAt: Instant | null;
}

/**
 * Stage 2 (contract 3, E-24, E-25): `T` must be after the active window's
 * start, and the old source must hold no reading measured at or after `T`;
 * otherwise `REPLACEMENT_CONFLICT`. Both are temporary: once the clock passes
 * the instant, the same request succeeds.
 */
export function decideReplacementInstant(facts: ReplacementInstantFacts): ReplacementDecision {
  const { activeValidFrom, replacedAt, newestOldMeasuredAt } = facts;
  if (replacedAt <= activeValidFrom) {
    return { ok: false, refusal: 'REPLACEMENT_CONFLICT' };
  }
  if (newestOldMeasuredAt !== null && newestOldMeasuredAt >= replacedAt) {
    return { ok: false, refusal: 'REPLACEMENT_CONFLICT' };
  }
  return { ok: true };
}

/** The windows a replacement at `T` leaves (K-1): old `[from, T)`, new `[T, open)`. */
export interface ReplacedWindows {
  readonly closed: AssignmentWindow;
  readonly opened: AssignmentWindow;
}

/**
 * Closes the active window at `T` and opens the new source's window at `T`,
 * so every instant belongs to exactly one source (K-1, Flow D contract 1).
 */
export function replaceWindows(
  active: AssignmentWindow,
  newTelemetrySourceId: string,
  replacedAt: Instant,
): ReplacedWindows {
  return {
    closed: { telemetrySourceId: active.telemetrySourceId, validFrom: active.validFrom, validTo: replacedAt },
    opened: { telemetrySourceId: newTelemetrySourceId, validFrom: replacedAt, validTo: null },
  };
}

/**
 * The 409 code of a constraint violation on the new source (Flow D
 * contract 8): `SOURCE_IN_USE`, the code of the pre-check. A concurrent
 * request claimed the same source, or the new window would start inside an
 * earlier window of that source (E-33). Any other failure maps to nothing and
 * stays an unexpected error that rolls back.
 */
export function replacementConflictOf(
  sqlState: string | undefined,
  constraint: string | undefined,
): 'SOURCE_IN_USE' | undefined {
  return constraintConflictOf(sqlState, constraint) === 'SOURCE_IN_USE' ? 'SOURCE_IN_USE' : undefined;
}
