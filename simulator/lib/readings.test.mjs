import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createPlanner, createRandom, formatMeasuredAt, formatOffset, powerWatts, solarFactor } from './readings.mjs';

const NOON_UTC = Date.parse('2026-01-15T12:00:00Z');
const HOUR = 3_600_000;

describe('createRandom', () => {
  it('repeats for the same seed and stays in [0, 1)', () => {
    const a = createRandom(7);
    const b = createRandom(7);
    for (let i = 0; i < 1000; i += 1) {
      const value = a();
      assert.equal(value, b());
      assert.ok(value >= 0 && value < 1);
    }
  });

  it('differs for different seeds', () => {
    assert.notEqual(createRandom(1)(), createRandom(2)());
  });
});

describe('solarFactor', () => {
  it('peaks at local noon and is 0 at sunrise, sunset and night', () => {
    assert.equal(solarFactor(NOON_UTC, 0), 1);
    assert.equal(solarFactor(NOON_UTC - 6 * HOUR, 0), 0);
    assert.equal(solarFactor(NOON_UTC + 6 * HOUR, 0), 0);
    assert.equal(solarFactor(NOON_UTC + 12 * HOUR, 0), 0);
    assert.ok(Math.abs(solarFactor(NOON_UTC - 3 * HOUR, 0) - Math.SQRT1_2) < 1e-9);
  });

  it('follows the offset: 04:00 UTC is noon at +08:00', () => {
    assert.equal(solarFactor(NOON_UTC - 8 * HOUR, 480), 1);
    assert.equal(solarFactor(NOON_UTC + 5 * HOUR, -300), 1);
  });

  it('handles instants before 1970', () => {
    assert.equal(solarFactor(-12 * HOUR, 0), 1);
  });
});

describe('powerWatts', () => {
  const base = { epochMs: NOON_UTC, profile: 'solar', peakKw: 50, noise: 0, offsetMinutes: 0, random: () => 0.5 };

  it('is the peak at noon without noise, and 0 at night', () => {
    assert.equal(powerWatts(base), 50_000);
    assert.equal(powerWatts({ ...base, epochMs: NOON_UTC + 12 * HOUR }), 0);
  });

  it('is the peak at any time with the flat profile', () => {
    assert.equal(powerWatts({ ...base, profile: 'flat', epochMs: NOON_UTC + 12 * HOUR }), 50_000);
  });

  it('applies noise in both directions and returns whole watts', () => {
    assert.equal(powerWatts({ ...base, noise: 0.1, random: () => 0 }), 45_000);
    assert.equal(powerWatts({ ...base, noise: 0.1, random: () => 0.999999 }), 55_000);
    assert.ok(Number.isInteger(powerWatts({ ...base, peakKw: 1.2345, noise: 0.3, random: () => 0.123 })));
  });

  it('never goes below 0 or above the API limit', () => {
    assert.equal(powerWatts({ ...base, noise: 1, random: () => 0 }), 0);
    assert.equal(powerWatts({ ...base, peakKw: 1e12, noise: 1, random: () => 0.999 }), 1_000_000_000_000);
  });
});

describe('formatMeasuredAt', () => {
  it('writes Z by default', () => {
    assert.equal(formatMeasuredAt(Date.parse('2026-01-15T10:08:00.123Z'), null), '2026-01-15T10:08:00.123Z');
  });

  it('writes the same instant in an offset', () => {
    const epochMs = Date.parse('2026-01-15T20:08:00.5Z');
    assert.equal(formatMeasuredAt(epochMs, 480), '2026-01-16T04:08:00.500+08:00');
    assert.equal(formatMeasuredAt(epochMs, -330), '2026-01-15T14:38:00.500-05:30');
    assert.equal(Date.parse(formatMeasuredAt(epochMs, 480)), epochMs);
  });

  it('formats offsets', () => {
    assert.equal(formatOffset(0), '+00:00');
    assert.equal(formatOffset(480), '+08:00');
    assert.equal(formatOffset(-330), '-05:30');
  });
});

describe('createPlanner', () => {
  const inverters = [
    { assetId: 'A1', sourceId: 'S1' },
    { assetId: 'A2', sourceId: 'S2' },
  ];
  const settings = {
    inverters,
    runId: 'r1',
    profile: 'flat',
    peakKw: 40,
    noise: 0,
    utcOffsetMinutes: 0,
    writeOffset: false,
    duplicateRate: 0,
    lateRate: 0,
  };

  it('plans one on-time reading per inverter per round with unique event IDs', () => {
    const planner = createPlanner({ ...settings, random: () => 0.5 });
    const first = planner.next(Date.parse('2026-01-15T10:08:00Z'));
    assert.deepEqual(first.map((send) => [send.inverter.assetId, send.kind, send.body]), [
      ['A1', 'on-time', { telemetrySourceId: 'S1', eventId: 'sim-r1-1', measuredAt: '2026-01-15T10:08:00.000Z', powerWatts: 40_000 }],
      ['A2', 'on-time', { telemetrySourceId: 'S2', eventId: 'sim-r1-2', measuredAt: '2026-01-15T10:08:00.000Z', powerWatts: 40_000 }],
    ]);
    const second = planner.next(Date.parse('2026-01-15T10:08:10Z'));
    assert.deepEqual(second.map((send) => send.body.eventId), ['sim-r1-3', 'sim-r1-4']);
    assert.deepEqual(planner.flush(), []);
  });

  it('writes measuredAt in the offset when asked', () => {
    const planner = createPlanner({ ...settings, utcOffsetMinutes: 480, writeOffset: true, random: () => 0.5 });
    assert.equal(planner.next(Date.parse('2026-01-15T10:08:00Z'))[0].body.measuredAt, '2026-01-15T18:08:00.000+08:00');
  });

  it('resends a reading with the same event ID at the duplicate rate', () => {
    const planner = createPlanner({ ...settings, inverters: [inverters[0]], duplicateRate: 0.5, random: () => 0.4 });
    const sends = planner.next(NOON_UTC);
    assert.deepEqual(sends.map((send) => send.kind), ['on-time', 'duplicate']);
    assert.deepEqual(sends[1].body, sends[0].body);
  });

  it('holds a reading back and sends it after the next, newer one', () => {
    const planner = createPlanner({ ...settings, inverters: [inverters[0]], lateRate: 0.5, random: () => 0.4 });
    assert.deepEqual(planner.next(NOON_UTC), []);
    const sends = planner.next(NOON_UTC + 10_000);
    assert.deepEqual(sends.map((send) => [send.kind, send.body.eventId]), [
      ['on-time', 'sim-r1-2'],
      ['late', 'sim-r1-1'],
    ]);
    assert.ok(Date.parse(sends[1].body.measuredAt) < Date.parse(sends[0].body.measuredAt));
    assert.deepEqual(planner.next(NOON_UTC + 20_000), [], 'the round after a late send can hold again');
  });

  it('flushes held readings before stopping', () => {
    const planner = createPlanner({ ...settings, lateRate: 1, random: () => 0.4 });
    assert.deepEqual(planner.next(NOON_UTC), []);
    const flushed = planner.flush();
    assert.deepEqual(flushed.map((send) => [send.inverter.assetId, send.kind, send.body.eventId]), [
      ['A1', 'late', 'sim-r1-1'],
      ['A2', 'late', 'sim-r1-2'],
    ]);
    assert.deepEqual(planner.flush(), []);
  });
});
