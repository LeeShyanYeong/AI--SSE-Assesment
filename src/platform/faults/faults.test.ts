import { describe, expect, it } from 'vitest';
import { FAULT_POINTS, FaultSwitch, InjectedFault, isFaultPoint, noFaults } from './index.js';

describe('fault points', () => {
  it('has the one point of blueprint §8.4', () => {
    expect(FAULT_POINTS).toEqual(['replacement.after-close-old']);
    expect(isFaultPoint('replacement.after-close-old')).toBe(true);
    expect(isFaultPoint('replacement')).toBe(false);
    expect(isFaultPoint(1)).toBe(false);
  });
});

describe('FaultSwitch', () => {
  it('does nothing while unarmed', () => {
    const faults = new FaultSwitch();
    expect(() => faults.check('replacement.after-close-old')).not.toThrow();
  });

  it('throws once after being armed', () => {
    const faults = new FaultSwitch();
    faults.arm('replacement.after-close-old');
    expect(faults.isArmed('replacement.after-close-old')).toBe(true);
    expect(() => faults.check('replacement.after-close-old')).toThrow(InjectedFault);
    expect(faults.isArmed('replacement.after-close-old')).toBe(false);
    expect(() => faults.check('replacement.after-close-old')).not.toThrow();
  });

  it('names the point in the error', () => {
    const error = new InjectedFault('replacement.after-close-old');
    expect(error.message).toBe('Injected fault at replacement.after-close-old');
    expect(error.point).toBe('replacement.after-close-old');
    expect(error.name).toBe('InjectedFault');
  });

  it('forgets armed faults when cleared', () => {
    const faults = new FaultSwitch();
    faults.arm('replacement.after-close-old');
    faults.clear();
    expect(() => faults.check('replacement.after-close-old')).not.toThrow();
  });
});

describe('noFaults', () => {
  it('never throws', () => {
    expect(() => noFaults.check('replacement.after-close-old')).not.toThrow();
  });
});
