import { afterEach, describe, expect, it, vi } from 'vitest';
import { TestClock, systemClock, type Clock } from './index.js';

const fixedClock = (instant: bigint): Clock => ({ now: () => instant });

describe('systemClock', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reads the injected source and scales milliseconds to microseconds', () => {
    const clock = systemClock(() => 1_768_471_680_123);
    expect(clock.now()).toBe(1_768_471_680_123_000n);
  });

  it('reads the source on every call', () => {
    let milliseconds = 1_000;
    const clock = systemClock(() => milliseconds);
    expect(clock.now()).toBe(1_000_000n);
    milliseconds = 2_000;
    expect(clock.now()).toBe(2_000_000n);
  });

  it('defaults to Date.now', () => {
    vi.useFakeTimers({ now: 1_768_471_680_000, toFake: ['Date'] });
    expect(systemClock().now()).toBe(1_768_471_680_000_000n);
  });
});

describe('TestClock', () => {
  it('starts released and follows the clock it wraps', () => {
    let current = 5n;
    const clock = new TestClock({ now: () => current });
    expect(clock.now()).toBe(5n);
    current = 6n;
    expect(clock.now()).toBe(6n);
    expect(clock.pinnedAt()).toBeUndefined();
  });

  it('returns the pinned instant and does not tick', () => {
    let current = 5n;
    const clock = new TestClock({ now: () => current });
    clock.pin(100n);
    current = 6n;
    expect(clock.now()).toBe(100n);
    expect(clock.now()).toBe(100n);
    expect(clock.pinnedAt()).toBe(100n);
  });

  it('can pin the epoch itself', () => {
    const clock = new TestClock(fixedClock(5n));
    clock.pin(0n);
    expect(clock.now()).toBe(0n);
  });

  it('moves when pinned again', () => {
    const clock = new TestClock(fixedClock(5n));
    clock.pin(100n);
    clock.pin(200n);
    expect(clock.now()).toBe(200n);
  });

  it('follows the wrapped clock again after release', () => {
    const clock = new TestClock(fixedClock(5n));
    clock.pin(100n);
    clock.release();
    expect(clock.now()).toBe(5n);
    expect(clock.pinnedAt()).toBeUndefined();
  });
});
