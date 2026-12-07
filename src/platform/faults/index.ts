/**
 * Fault injection for the test profile (blueprint §8.4, E-13). A use case asks
 * `faults.check(point)` at a named point; outside the test profile nothing is
 * ever armed, so the check does nothing.
 */

export const FAULT_POINTS = ['replacement.after-close-old'] as const;
export type FaultPoint = (typeof FAULT_POINTS)[number];

export function isFaultPoint(value: unknown): value is FaultPoint {
  return typeof value === 'string' && (FAULT_POINTS as readonly string[]).includes(value);
}

/** Thrown at an armed fault point. */
export class InjectedFault extends Error {
  constructor(readonly point: FaultPoint) {
    super(`Injected fault at ${point}`);
    this.name = 'InjectedFault';
  }
}

export interface Faults {
  /** Throws InjectedFault once if the point is armed. */
  check(point: FaultPoint): void;
}

/** Never throws: the faults of every profile other than test. */
export const noFaults: Faults = { check: () => undefined };

/** One-shot faults, armed over /_test/faults. */
export class FaultSwitch implements Faults {
  private readonly armed = new Set<FaultPoint>();

  arm(point: FaultPoint): void {
    this.armed.add(point);
  }

  clear(): void {
    this.armed.clear();
  }

  isArmed(point: FaultPoint): boolean {
    return this.armed.has(point);
  }

  check(point: FaultPoint): void {
    if (this.armed.delete(point)) {
      throw new InjectedFault(point);
    }
  }
}
