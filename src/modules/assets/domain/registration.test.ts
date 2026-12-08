import { describe, expect, it } from 'vitest';
import {
  ASSET_ID_UNIQUE_CONSTRAINT,
  EXCLUSION_VIOLATION,
  ONE_ACTIVE_SOURCE_INDEX,
  SOURCE_WINDOWS_CONSTRAINT,
  UNIQUE_VIOLATION,
  constraintConflictOf,
  decideRegistration,
  type RegistrationFacts,
} from './registration.js';

const clear: RegistrationFacts = { plantInTenant: true, assetIdTaken: false, sourceInUse: false };

describe('decideRegistration (Flow A, in diagram order)', () => {
  it('allows a registration when the plant is the tenant\'s, the asset ID is free and the source is not in use', () => {
    expect(decideRegistration(clear)).toEqual({ ok: true });
  });

  it('refuses a plant outside the caller\'s tenant with NOT_FOUND', () => {
    expect(decideRegistration({ ...clear, plantInTenant: false })).toEqual({ ok: false, refusal: 'NOT_FOUND' });
  });

  it('refuses an asset ID taken in the tenant with ASSET_ID_TAKEN', () => {
    expect(decideRegistration({ ...clear, assetIdTaken: true })).toEqual({ ok: false, refusal: 'ASSET_ID_TAKEN' });
  });

  it('refuses a source in use (active on an asset) with SOURCE_IN_USE', () => {
    expect(decideRegistration({ ...clear, sourceInUse: true })).toEqual({
      ok: false,
      refusal: 'SOURCE_IN_USE',
    });
  });

  it('checks the plant before the asset ID and the source', () => {
    expect(
      decideRegistration({ plantInTenant: false, assetIdTaken: true, sourceInUse: true }),
    ).toEqual({ ok: false, refusal: 'NOT_FOUND' });
  });

  it('checks the asset ID before the source', () => {
    expect(decideRegistration({ ...clear, assetIdTaken: true, sourceInUse: true })).toEqual({
      ok: false,
      refusal: 'ASSET_ID_TAKEN',
    });
  });
});

describe('constraintConflictOf (Flow A contract 3, Flow D contract 8)', () => {
  it('uses the SQLSTATEs of a unique violation and of an exclusion violation', () => {
    expect(UNIQUE_VIOLATION).toBe('23505');
    expect(EXCLUSION_VIOLATION).toBe('23P01');
  });

  it('names the constraints of blueprint §5.2 as the migrations create them', () => {
    expect(ASSET_ID_UNIQUE_CONSTRAINT).toBe('inverter_assets_tenant_id_asset_id_key');
    expect(ONE_ACTIVE_SOURCE_INDEX).toBe('ux_one_active_source');
    expect(SOURCE_WINDOWS_CONSTRAINT).toBe('ex_source_windows');
  });

  it('maps a race on the asset ID to ASSET_ID_TAKEN, the code of the pre-check', () => {
    expect(constraintConflictOf('23505', 'inverter_assets_tenant_id_asset_id_key')).toBe('ASSET_ID_TAKEN');
  });

  it('maps a race on the source (a second active window) to SOURCE_IN_USE, the code of the pre-check', () => {
    expect(constraintConflictOf('23505', 'ux_one_active_source')).toBe('SOURCE_IN_USE');
  });

  it('maps a window that overlaps another window of its source to SOURCE_IN_USE (E-33)', () => {
    expect(constraintConflictOf('23P01', 'ex_source_windows')).toBe('SOURCE_IN_USE');
  });

  it('maps nothing for another unique or exclusion constraint', () => {
    expect(constraintConflictOf('23505', 'ux_one_active_assignment')).toBeUndefined();
    expect(constraintConflictOf('23505', 'inverter_assets_tenant_id_id_key')).toBeUndefined();
    expect(constraintConflictOf('23505', 'telemetry_source_assignments_telemetry_source_id_key')).toBeUndefined();
    expect(constraintConflictOf('23P01', 'telemetry_source_assignments_asset_pk_tstzrange_excl')).toBeUndefined();
  });

  it('maps nothing for a known constraint under the SQLSTATE of another kind of violation', () => {
    expect(constraintConflictOf('23P01', 'inverter_assets_tenant_id_asset_id_key')).toBeUndefined();
    expect(constraintConflictOf('23P01', 'ux_one_active_source')).toBeUndefined();
    expect(constraintConflictOf('23505', 'ex_source_windows')).toBeUndefined();
  });

  it('maps nothing for another SQLSTATE on a known constraint', () => {
    expect(constraintConflictOf('23503', 'inverter_assets_tenant_id_asset_id_key')).toBeUndefined();
    expect(constraintConflictOf('40P01', 'ux_one_active_source')).toBeUndefined();
    expect(constraintConflictOf('40001', 'ex_source_windows')).toBeUndefined();
  });

  it('maps nothing when the SQLSTATE or the constraint is missing', () => {
    expect(constraintConflictOf(undefined, 'inverter_assets_tenant_id_asset_id_key')).toBeUndefined();
    expect(constraintConflictOf(undefined, 'ux_one_active_source')).toBeUndefined();
    expect(constraintConflictOf(undefined, 'ex_source_windows')).toBeUndefined();
    expect(constraintConflictOf('23505', undefined)).toBeUndefined();
    expect(constraintConflictOf('23P01', undefined)).toBeUndefined();
    expect(constraintConflictOf(undefined, undefined)).toBeUndefined();
  });

  it('does not treat inherited object keys as constraints', () => {
    expect(constraintConflictOf('23505', 'toString')).toBeUndefined();
    expect(constraintConflictOf('23505', '__proto__')).toBeUndefined();
    expect(constraintConflictOf('23505', 'constructor')).toBeUndefined();
  });
});
