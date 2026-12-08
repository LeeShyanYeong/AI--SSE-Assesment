import { describe, expect, it } from 'vitest';
import {
  decideReplacementInstant,
  decideReplacementTarget,
  replaceWindows,
  replacementConflictOf,
  type ReplacementInstantFacts,
} from './replacement.js';

const SECOND = 1_000_000n;
const MINUTE = 60n * SECOND;
/** 2026-01-15T10:00:00Z in microseconds since the epoch. */
const TEN = 1_768_471_200n * SECOND;
const T = TEN + 21n * MINUTE;

describe('decideReplacementTarget (Flow D stage 1: asset, then new source)', () => {
  it('allows an asset of the tenant and a source that is not in use (never assigned, or retired)', () => {
    expect(decideReplacementTarget({ assetInTenant: true, newSourceInUse: false })).toEqual({ ok: true });
  });

  it('refuses an asset outside the caller\'s tenant with NOT_FOUND', () => {
    expect(decideReplacementTarget({ assetInTenant: false, newSourceInUse: false })).toEqual({
      ok: false,
      refusal: 'NOT_FOUND',
    });
  });

  it('refuses a source in use (active on this asset or another) with SOURCE_IN_USE', () => {
    expect(decideReplacementTarget({ assetInTenant: true, newSourceInUse: true })).toEqual({
      ok: false,
      refusal: 'SOURCE_IN_USE',
    });
  });

  it('checks the asset before the source (contract 7)', () => {
    expect(decideReplacementTarget({ assetInTenant: false, newSourceInUse: true })).toEqual({
      ok: false,
      refusal: 'NOT_FOUND',
    });
  });
});

describe('decideReplacementInstant (Flow D stage 2: T after the window start, no old reading at or after T)', () => {
  const clear: ReplacementInstantFacts = { activeValidFrom: TEN, replacedAt: T, newestOldMeasuredAt: null };
  const conflict = { ok: false, refusal: 'REPLACEMENT_CONFLICT' };

  it('allows T after the window start when the old source holds no reading', () => {
    expect(decideReplacementInstant(clear)).toEqual({ ok: true });
  });

  it('refuses T equal to the window start (E-25: no empty window)', () => {
    expect(decideReplacementInstant({ ...clear, replacedAt: TEN })).toEqual(conflict);
  });

  it('allows T one microsecond after the window start', () => {
    expect(decideReplacementInstant({ ...clear, replacedAt: TEN + 1n })).toEqual({ ok: true });
  });

  it('refuses T before the window start', () => {
    expect(decideReplacementInstant({ ...clear, replacedAt: TEN - 1n })).toEqual(conflict);
  });

  it('refuses when the old source holds a reading measured exactly at T (E-24)', () => {
    expect(decideReplacementInstant({ ...clear, newestOldMeasuredAt: T })).toEqual(conflict);
  });

  it('refuses when the old source holds a reading measured after T (device clock ahead)', () => {
    expect(decideReplacementInstant({ ...clear, newestOldMeasuredAt: T + 1n })).toEqual(conflict);
  });

  it('allows when the newest old reading is one microsecond before T', () => {
    expect(decideReplacementInstant({ ...clear, newestOldMeasuredAt: T - 1n })).toEqual({ ok: true });
  });

  it('allows when the newest old reading is well before T', () => {
    expect(decideReplacementInstant({ ...clear, newestOldMeasuredAt: TEN + 8n * MINUTE })).toEqual({ ok: true });
  });

  it('refuses when both rules are broken', () => {
    expect(decideReplacementInstant({ activeValidFrom: T, replacedAt: T, newestOldMeasuredAt: T })).toEqual(conflict);
  });

  it('treats no reading as no conflict even at or before the epoch', () => {
    expect(decideReplacementInstant({ activeValidFrom: -10n, replacedAt: 0n, newestOldMeasuredAt: null })).toEqual({
      ok: true,
    });
    expect(decideReplacementInstant({ activeValidFrom: -10n, replacedAt: -1n, newestOldMeasuredAt: null })).toEqual({
      ok: true,
    });
  });

  it('treats a reading measured at the epoch as a reading', () => {
    expect(decideReplacementInstant({ activeValidFrom: -10n, replacedAt: 0n, newestOldMeasuredAt: 0n })).toEqual(
      conflict,
    );
  });

  it('becomes allowed once the clock passes the conflicting reading (the conflict is temporary)', () => {
    const reading = TEN + 25n * MINUTE + 20n * SECOND;
    expect(decideReplacementInstant({ ...clear, replacedAt: reading, newestOldMeasuredAt: reading })).toEqual(conflict);
    expect(decideReplacementInstant({ ...clear, replacedAt: reading + SECOND, newestOldMeasuredAt: reading })).toEqual({
      ok: true,
    });
  });
});

describe('replaceWindows (K-1: close the old window at T, open the new one at T)', () => {
  it('closes the active window at T and opens the new source from T, open-ended', () => {
    expect(replaceWindows({ telemetrySourceId: 'S1', validFrom: TEN, validTo: null }, 'S4', T)).toEqual({
      closed: { telemetrySourceId: 'S1', validFrom: TEN, validTo: T },
      opened: { telemetrySourceId: 'S4', validFrom: T, validTo: null },
    });
  });

  it('leaves no gap and no overlap: the old end is the new start', () => {
    const { closed, opened } = replaceWindows({ telemetrySourceId: 'S4', validFrom: T, validTo: null }, 'S5', T + 1n);
    expect(closed.validTo).toBe(opened.validFrom);
    expect(closed.validFrom).toBe(T);
  });
});

describe('replacementConflictOf (Flow D contract 8)', () => {
  it('maps a race on the new source (a second active window) to SOURCE_IN_USE, the code of the pre-check', () => {
    expect(replacementConflictOf('23505', 'ux_one_active_source')).toBe('SOURCE_IN_USE');
  });

  it('maps a new window that overlaps an earlier window of its source to SOURCE_IN_USE (E-33)', () => {
    expect(replacementConflictOf('23P01', 'ex_source_windows')).toBe('SOURCE_IN_USE');
  });

  it('maps a violation of any other constraint to nothing', () => {
    expect(replacementConflictOf('23505', 'inverter_assets_tenant_id_asset_id_key')).toBeUndefined();
    expect(replacementConflictOf('23505', 'ux_one_active_assignment')).toBeUndefined();
    expect(replacementConflictOf('23P01', 'telemetry_source_assignments_asset_pk_tstzrange_excl')).toBeUndefined();
    expect(replacementConflictOf('23505', undefined)).toBeUndefined();
  });

  it('maps another SQLSTATE on the source constraints to nothing', () => {
    expect(replacementConflictOf('23503', 'ux_one_active_source')).toBeUndefined();
    expect(replacementConflictOf('23P01', 'ux_one_active_source')).toBeUndefined();
    expect(replacementConflictOf('23505', 'ex_source_windows')).toBeUndefined();
    expect(replacementConflictOf(undefined, 'ux_one_active_source')).toBeUndefined();
    expect(replacementConflictOf(undefined, 'ex_source_windows')).toBeUndefined();
  });

  it('maps a failure without SQLSTATE or constraint to nothing', () => {
    expect(replacementConflictOf(undefined, undefined)).toBeUndefined();
  });
});
