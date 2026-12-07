/**
 * Monitoring decisions (blueprint K-3, Flow C, §8.2). Pure: plain values in,
 * a decision out; no I/O, no clock.
 */
import type { Duration, Instant } from '../../../platform/time/index.js';

export type MonitoringStatus = 'FRESH' | 'STALE' | 'NO_READING';

/**
 * Freshness, computed per request (K-3, ADR-006): no reading of the active
 * source is NO_READING; otherwise `now - measuredAt <= window` is FRESH (so
 * exactly five minutes is still FRESH) and anything older is STALE.
 */
export function freshnessOf(
  measuredAt: Instant | null,
  now: Instant,
  freshnessWindow: Duration,
): MonitoringStatus {
  if (measuredAt === null) {
    return 'NO_READING';
  }
  return now - measuredAt <= freshnessWindow ? 'FRESH' : 'STALE';
}

/**
 * Watts to kilowatts, exactly (§8.2 `powerKw`): the decimal `watts / 1000`
 * with three decimals is built as text in integer arithmetic, then read as a
 * number. Up to 10^12 W that is at most 13 significant digits, so the number
 * is the nearest double to the decimal and serialises back to it unchanged.
 */
export function kilowattsOf(watts: bigint): number {
  if (watts < 0n) {
    throw new RangeError(`Power cannot be negative: ${watts} W`);
  }
  return Number(`${watts / 1000n}.${(watts % 1000n).toString().padStart(3, '0')}`);
}
