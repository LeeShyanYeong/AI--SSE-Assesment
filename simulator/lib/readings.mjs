// Synthetic readings: the power model, measuredAt formatting and the planner
// that decides, per round, which readings go out and in what order. Pure: the
// time and the random numbers are passed in.

const MINUTES_PER_DAY = 24 * 60;
const SUNRISE_MINUTE = 6 * 60;
const SUNSET_MINUTE = 18 * 60;
/** Upper bound of powerWatts (blueprint §8.2). */
const MAX_WATTS = 1_000_000_000_000;

/** A seeded random number generator (mulberry32) returning values in [0, 1). */
export function createRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Share of peak power at an instant: a half sine from 06:00 to 18:00 local time, 0 at night. */
export function solarFactor(epochMs, offsetMinutes) {
  const minuteOfDay = (((Math.floor(epochMs / 60_000) + offsetMinutes) % MINUTES_PER_DAY) + MINUTES_PER_DAY) % MINUTES_PER_DAY;
  if (minuteOfDay <= SUNRISE_MINUTE || minuteOfDay >= SUNSET_MINUTE) {
    return 0;
  }
  return Math.sin((Math.PI * (minuteOfDay - SUNRISE_MINUTE)) / (SUNSET_MINUTE - SUNRISE_MINUTE));
}

/** Power in whole watts, never negative: the curve of the profile times peak, with noise. */
export function powerWatts({ epochMs, profile, peakKw, noise, offsetMinutes, random }) {
  const factor = profile === 'flat' ? 1 : solarFactor(epochMs, offsetMinutes);
  const variation = 1 + noise * (2 * random() - 1);
  const watts = Math.round(peakKw * 1000 * factor * variation);
  return Math.min(Math.max(watts, 0), MAX_WATTS);
}

/** "+08:00" for 480, "-05:30" for -330, "+00:00" for 0. */
export function formatOffset(minutes) {
  const sign = minutes < 0 ? '-' : '+';
  const absolute = Math.abs(minutes);
  return `${sign}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}`;
}

/**
 * The RFC 3339 form blueprint §8.2 accepts: milliseconds, then `Z` when
 * `offsetMinutes` is null, else the same instant written in that offset.
 */
export function formatMeasuredAt(epochMs, offsetMinutes) {
  if (offsetMinutes === null) {
    return new Date(epochMs).toISOString();
  }
  const shifted = new Date(epochMs + offsetMinutes * 60_000).toISOString();
  return `${shifted.slice(0, -1)}${formatOffset(offsetMinutes)}`;
}

function pad(value) {
  return String(value).padStart(2, '0');
}

/**
 * Plans the readings of each round. A reading may be held back and sent one
 * round later, after the newer reading of the same source (late-rate), and a
 * reading sent on time may be sent twice with the same eventId (duplicate-rate).
 * Each send is { inverter, kind: 'on-time' | 'late' | 'duplicate', body }.
 */
export function createPlanner({ inverters, runId, profile, peakKw, noise, utcOffsetMinutes, writeOffset, duplicateRate, lateRate, random }) {
  let sequence = 0;
  const held = new Map();

  function reading(inverter, epochMs) {
    sequence += 1;
    return {
      telemetrySourceId: inverter.sourceId,
      eventId: `sim-${runId}-${sequence}`,
      measuredAt: formatMeasuredAt(epochMs, writeOffset ? utcOffsetMinutes : null),
      powerWatts: powerWatts({ epochMs, profile, peakKw, noise, offsetMinutes: utcOffsetMinutes, random }),
    };
  }

  return {
    /** The sends of one round taken at `epochMs`, in the order to send them. */
    next(epochMs) {
      const sends = [];
      for (const inverter of inverters) {
        const body = reading(inverter, epochMs);
        const late = held.get(inverter.sourceId);
        if (late === undefined && random() < lateRate) {
          held.set(inverter.sourceId, body);
          continue;
        }
        sends.push({ inverter, kind: 'on-time', body });
        if (late !== undefined) {
          held.delete(inverter.sourceId);
          sends.push({ inverter, kind: 'late', body: late });
        }
        if (random() < duplicateRate) {
          sends.push({ inverter, kind: 'duplicate', body });
        }
      }
      return sends;
    },
    /** Readings still held back, to send before stopping. */
    flush() {
      const sends = inverters
        .filter((inverter) => held.has(inverter.sourceId))
        .map((inverter) => ({ inverter, kind: 'late', body: held.get(inverter.sourceId) }));
      held.clear();
      return sends;
    },
  };
}
