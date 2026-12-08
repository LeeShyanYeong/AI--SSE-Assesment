import { describe, expect, it } from 'vitest';
import {
  activeAssignmentOf,
  firstAssignment,
  windowContaining,
  windowContains,
  type AssignmentWindow,
} from './assignment.js';

const T0 = 1_768_471_200_000_000n; // 2026-01-15T10:00:00Z
const T1 = T0 + 21n * 60_000_000n; // 10:21

describe('firstAssignment (Flow A contract 1)', () => {
  it('opens the window [now, open) for the source', () => {
    expect(firstAssignment('S1', T0)).toEqual({ telemetrySourceId: 'S1', validFrom: T0, validTo: null });
  });

  it('keeps the instant exactly, to the microsecond', () => {
    expect(firstAssignment('S1', T0 + 1n).validFrom).toBe(T0 + 1n);
  });
});

describe('activeAssignmentOf', () => {
  const closed: AssignmentWindow = { telemetrySourceId: 'S1', validFrom: T0, validTo: T1 };
  const open: AssignmentWindow = { telemetrySourceId: 'S4', validFrom: T1, validTo: null };

  it('is the window whose end is open', () => {
    expect(activeAssignmentOf([closed, open])).toBe(open);
    expect(activeAssignmentOf([open, closed])).toBe(open);
  });

  it('is the only window of a newly registered asset', () => {
    expect(activeAssignmentOf([open])).toBe(open);
  });

  it('is undefined when every window is closed or there is none', () => {
    expect(activeAssignmentOf([closed])).toBeUndefined();
    expect(activeAssignmentOf([])).toBeUndefined();
  });

  it('treats a window that ends at the epoch (0) as closed, not open', () => {
    const endsAtEpoch: AssignmentWindow = { telemetrySourceId: 'S0', validFrom: -1n, validTo: 0n };
    expect(activeAssignmentOf([endsAtEpoch])).toBeUndefined();
  });
});

describe('windowContains: valid_from <= measured_at < valid_to (K-1, Flow B contract 2)', () => {
  const closed = { validFrom: T0, validTo: T1 };
  const open = { validFrom: T1, validTo: null };

  it('includes the start of the window, to the microsecond', () => {
    expect(windowContains(closed, T0)).toBe(true);
    expect(windowContains(open, T1)).toBe(true);
  });

  it('excludes one microsecond before the start', () => {
    expect(windowContains(closed, T0 - 1n)).toBe(false);
    expect(windowContains(open, T1 - 1n)).toBe(false);
  });

  it('includes one microsecond after the start', () => {
    expect(windowContains(closed, T0 + 1n)).toBe(true);
  });

  it('includes one microsecond before the end', () => {
    expect(windowContains(closed, T1 - 1n)).toBe(true);
  });

  it('excludes the end itself and anything after it', () => {
    expect(windowContains(closed, T1)).toBe(false);
    expect(windowContains(closed, T1 + 1n)).toBe(false);
  });

  it('has no end while it is open', () => {
    expect(windowContains(open, T1 + 10n ** 12n)).toBe(true);
  });

  it('puts the replacement instant in exactly one of two adjacent windows', () => {
    expect([windowContains(closed, T1), windowContains(open, T1)]).toEqual([false, true]);
    expect([windowContains(closed, T1 - 1n), windowContains(open, T1 - 1n)]).toEqual([true, false]);
  });

  it('treats an end at the epoch (0) as an end, not as open', () => {
    expect(windowContains({ validFrom: -10n, validTo: 0n }, 0n)).toBe(false);
    expect(windowContains({ validFrom: -10n, validTo: 0n }, -1n)).toBe(true);
  });
});

describe('windowContaining: the one window of a source that holds the instant (Flow B contract 1, ADR-003)', () => {
  const T2 = T1 + 9n * 60_000_000n; // 10:30
  // S1 on A1 from 10:00 to 10:21, retired, then assigned again from 10:30.
  const first = { id: 'first', validFrom: T0, validTo: T1 };
  const second = { id: 'second', validFrom: T2, validTo: null };

  it('is the single window of a source that was never retired', () => {
    const only = { id: 'only', validFrom: T0, validTo: null };
    expect(windowContaining([only], T0)).toBe(only);
    expect(windowContaining([only], T2)).toBe(only);
  });

  it('is the earlier window for an instant inside it, up to one microsecond before its end', () => {
    expect(windowContaining([first, second], T0)).toBe(first);
    expect(windowContaining([first, second], T1 - 1n)).toBe(first);
  });

  it('is the later window from its first instant on', () => {
    expect(windowContaining([first, second], T2)).toBe(second);
    expect(windowContaining([first, second], T2 + 1n)).toBe(second);
  });

  it('is undefined between the two windows: the end of the first to one microsecond before the second', () => {
    expect(windowContaining([first, second], T1)).toBeUndefined();
    expect(windowContaining([first, second], T2 - 1n)).toBeUndefined();
  });

  it('is undefined before the first window', () => {
    expect(windowContaining([first, second], T0 - 1n)).toBeUndefined();
  });

  it('does not depend on the order of the windows', () => {
    expect(windowContaining([second, first], T0)).toBe(first);
    expect(windowContaining([second, first], T2)).toBe(second);
    expect(windowContaining([second, first], T1)).toBeUndefined();
  });

  it('puts the instant two windows touch at in the later one only', () => {
    const later = { id: 'later', validFrom: T1, validTo: null };
    expect(windowContaining([first, later], T1)).toBe(later);
    expect(windowContaining([first, later], T1 - 1n)).toBe(first);
  });

  it('is undefined for a source without windows', () => {
    const none: (typeof first)[] = [];
    expect(windowContaining(none, T0)).toBeUndefined();
  });
});
