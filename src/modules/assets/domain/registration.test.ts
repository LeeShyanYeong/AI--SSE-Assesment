import { describe, expect, it } from 'vitest';
import {
  ASSET_ID_UNIQUE_CONSTRAINT,
  SOURCE_ID_UNIQUE_CONSTRAINT,
  UNIQUE_VIOLATION,
  decideRegistration,
  uniqueConflictOf,
  type RegistrationFacts,
} from './registration.js';

const clear: RegistrationFacts = { plantInTenant: true, assetIdTaken: false, sourceEverAssigned: false };

describe('decideRegistration (Flow A, in diagram order)', () => {
  it('allows a registration when the plant is the tenant\'s, the asset ID is free and the source is new', () => {
    expect(decideRegistration(clear)).toEqual({ ok: true });
  });

  it('refuses a plant outside the caller\'s tenant with NOT_FOUND', () => {
    expect(decideRegistration({ ...clear, plantInTenant: false })).toEqual({ ok: false, refusal: 'NOT_FOUND' });
  });

  it('refuses an asset ID taken in the tenant with ASSET_ID_TAKEN', () => {
    expect(decideRegistration({ ...clear, assetIdTaken: true })).toEqual({ ok: false, refusal: 'ASSET_ID_TAKEN' });
  });

  it('refuses a source that was ever assigned with SOURCE_IN_USE', () => {
    expect(decideRegistration({ ...clear, sourceEverAssigned: true })).toEqual({
      ok: false,
      refusal: 'SOURCE_IN_USE',
    });
  });

  it('checks the plant before the asset ID and the source', () => {
    expect(
      decideRegistration({ plantInTenant: false, assetIdTaken: true, sourceEverAssigned: true }),
    ).toEqual({ ok: false, refusal: 'NOT_FOUND' });
  });

  it('checks the asset ID before the source', () => {
    expect(decideRegistration({ ...clear, assetIdTaken: true, sourceEverAssigned: true })).toEqual({
      ok: false,
      refusal: 'ASSET_ID_TAKEN',
    });
  });
});

describe('uniqueConflictOf (Flow A contract 3, Flow D contract 8)', () => {
  it('uses the SQLSTATE of a unique violation', () => {
    expect(UNIQUE_VIOLATION).toBe('23505');
  });

  it('names the constraints of blueprint §5.2 as PostgreSQL generates them', () => {
    expect(ASSET_ID_UNIQUE_CONSTRAINT).toBe('inverter_assets_tenant_id_asset_id_key');
    expect(SOURCE_ID_UNIQUE_CONSTRAINT).toBe('telemetry_source_assignments_telemetry_source_id_key');
  });

  it('maps a race on the asset ID to ASSET_ID_TAKEN, the code of the pre-check', () => {
    expect(uniqueConflictOf('23505', 'inverter_assets_tenant_id_asset_id_key')).toBe('ASSET_ID_TAKEN');
  });

  it('maps a race on the source ID to SOURCE_IN_USE, the code of the pre-check', () => {
    expect(uniqueConflictOf('23505', 'telemetry_source_assignments_telemetry_source_id_key')).toBe(
      'SOURCE_IN_USE',
    );
  });

  it('maps nothing for another unique constraint', () => {
    expect(uniqueConflictOf('23505', 'ux_one_active_assignment')).toBeUndefined();
    expect(uniqueConflictOf('23505', 'inverter_assets_tenant_id_id_key')).toBeUndefined();
  });

  it('maps nothing for another SQLSTATE on a known constraint', () => {
    expect(uniqueConflictOf('23503', 'inverter_assets_tenant_id_asset_id_key')).toBeUndefined();
    expect(uniqueConflictOf('40P01', 'telemetry_source_assignments_telemetry_source_id_key')).toBeUndefined();
  });

  it('maps nothing when the SQLSTATE or the constraint is missing', () => {
    expect(uniqueConflictOf(undefined, 'inverter_assets_tenant_id_asset_id_key')).toBeUndefined();
    expect(uniqueConflictOf('23505', undefined)).toBeUndefined();
    expect(uniqueConflictOf(undefined, undefined)).toBeUndefined();
  });

  it('does not treat inherited object keys as constraints', () => {
    expect(uniqueConflictOf('23505', 'toString')).toBeUndefined();
    expect(uniqueConflictOf('23505', '__proto__')).toBeUndefined();
    expect(uniqueConflictOf('23505', 'constructor')).toBeUndefined();
  });
});
