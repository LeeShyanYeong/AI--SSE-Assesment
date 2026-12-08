/**
 * Source assignment windows (blueprint K-1, ADR-003): a source is linked to an
 * asset for the half-open window [validFrom, validTo); a null validTo is open.
 * Pure: no I/O, no clock.
 */
import type { Instant } from '../../../platform/time/index.js';

export interface AssignmentWindow {
  readonly telemetrySourceId: string;
  readonly validFrom: Instant;
  /** Excluded end; null while the assignment is active. */
  readonly validTo: Instant | null;
}

/** The first assignment of a newly registered asset: [now, open) (Flow A contract 1, A-12). */
export function firstAssignment(telemetrySourceId: string, now: Instant): AssignmentWindow {
  return { telemetrySourceId, validFrom: now, validTo: null };
}

/**
 * Whether the window holds the instant: `validFrom <= instant < validTo`, a
 * null `validTo` meaning open (K-1, Flow B contract 2). Start included, end
 * excluded, so at a replacement instant exactly one window holds it.
 */
export function windowContains(
  window: Pick<AssignmentWindow, 'validFrom' | 'validTo'>,
  instant: Instant,
): boolean {
  return window.validFrom <= instant && (window.validTo === null || instant < window.validTo);
}

/**
 * The window that holds the instant, among the windows of one source, or
 * undefined when none does. A retired source may be assigned again, so a
 * source can have several windows; they never overlap (ADR-003), so at most
 * one holds any instant (Flow B contract 1).
 */
export function windowContaining<W extends Pick<AssignmentWindow, 'validFrom' | 'validTo'>>(
  windows: readonly W[],
  instant: Instant,
): W | undefined {
  return windows.find((window) => windowContains(window, instant));
}

/** The active assignment: the window whose end is open. */
export function activeAssignmentOf(
  windows: readonly AssignmentWindow[],
): AssignmentWindow | undefined {
  return windows.find((window) => window.validTo === null);
}
