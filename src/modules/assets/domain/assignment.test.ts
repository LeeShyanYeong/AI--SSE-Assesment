import { describe, expect, it } from 'vitest';
import { activeAssignmentOf, firstAssignment, windowContains, type AssignmentWindow } from './assignment.js';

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
