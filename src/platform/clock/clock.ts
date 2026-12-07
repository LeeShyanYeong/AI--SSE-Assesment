/**
 * The Clock Provider (blueprint §4.3, ADR-007). Nothing else in the app reads
 * the system time: every "now" comes from a Clock.
 */
import { fromEpochMilliseconds, type Instant } from '../time/index.js';

export interface Clock {
  /** The current instant in UTC, truncated to microseconds. */
  now(): Instant;
}

/** Reads milliseconds since the epoch, as `Date.now` does. */
export type EpochMillisecondsSource = () => number;

/** The system clock. The source is injectable so unit tests never read real time. */
export function systemClock(readEpochMilliseconds: EpochMillisecondsSource = Date.now): Clock {
  return {
    now: () => fromEpochMilliseconds(readEpochMilliseconds()),
  };
}

/**
 * The test-profile clock (blueprint §8.4). Released, it returns the time of
 * the clock it wraps. Pinned, it returns the pinned instant and does not tick.
 * It starts released.
 */
export class TestClock implements Clock {
  private pinned: Instant | undefined;

  constructor(private readonly released: Clock) {}

  now(): Instant {
    return this.pinned ?? this.released.now();
  }

  /** Pins the clock at an instant until it is pinned again or released. */
  pin(instant: Instant): void {
    this.pinned = instant;
  }

  /** Returns the clock to the time of the clock it wraps. */
  release(): void {
    this.pinned = undefined;
  }

  /** The pinned instant, or undefined while the clock is released. */
  pinnedAt(): Instant | undefined {
    return this.pinned;
  }
}
