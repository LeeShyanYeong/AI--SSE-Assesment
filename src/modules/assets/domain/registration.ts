/**
 * Registration decisions (blueprint Flow A). Pure: plain values in, a decision
 * out; no I/O, no clock.
 */

/** Why a registration is refused; each is an error code of blueprint §8.3. */
export type RegistrationRefusal = 'NOT_FOUND' | 'ASSET_ID_TAKEN' | 'SOURCE_IN_USE';

/** What the pre-checks found, inside the registration's transaction. */
export interface RegistrationFacts {
  /** The plant exists in the caller's tenant. */
  readonly plantInTenant: boolean;
  /** The asset ID already exists in the caller's tenant. */
  readonly assetIdTaken: boolean;
  /** The source ID was ever assigned, to any asset of any tenant (blueprint A-8). */
  readonly sourceEverAssigned: boolean;
}

export type RegistrationDecision =
  | { readonly ok: true }
  | { readonly ok: false; readonly refusal: RegistrationRefusal };

/**
 * Decides a registration in the order of the Flow A diagram: plant, then asset
 * ID, then source. A request that breaks two rules gets the code of the first.
 */
export function decideRegistration(facts: RegistrationFacts): RegistrationDecision {
  if (!facts.plantInTenant) {
    return { ok: false, refusal: 'NOT_FOUND' };
  }
  if (facts.assetIdTaken) {
    return { ok: false, refusal: 'ASSET_ID_TAKEN' };
  }
  if (facts.sourceEverAssigned) {
    return { ok: false, refusal: 'SOURCE_IN_USE' };
  }
  return { ok: true };
}

/** SQLSTATE of a unique-constraint violation. */
export const UNIQUE_VIOLATION = '23505';

/** `UNIQUE (tenant_id, asset_id)` on `inverter_assets` (blueprint §5.2), as PostgreSQL names it. */
export const ASSET_ID_UNIQUE_CONSTRAINT = 'inverter_assets_tenant_id_asset_id_key';

/** `UNIQUE (telemetry_source_id)` on `telemetry_source_assignments` (blueprint §5.2), as PostgreSQL names it. */
export const SOURCE_ID_UNIQUE_CONSTRAINT = 'telemetry_source_assignments_telemetry_source_id_key';

/** Keyed by constraint name; a missing name (undefined) maps to nothing. */
const CONFLICT_OF_CONSTRAINT: ReadonlyMap<string | undefined, 'ASSET_ID_TAKEN' | 'SOURCE_IN_USE'> = new Map([
  [ASSET_ID_UNIQUE_CONSTRAINT, 'ASSET_ID_TAKEN'],
  [SOURCE_ID_UNIQUE_CONSTRAINT, 'SOURCE_IN_USE'],
]);

/**
 * The 409 code of a unique violation lost to a concurrent request (Flow A
 * contract 3, Flow D contract 8): the same code the pre-check gives. Any other
 * failure maps to nothing and stays an unexpected error.
 */
export function uniqueConflictOf(
  sqlState: string | undefined,
  constraint: string | undefined,
): 'ASSET_ID_TAKEN' | 'SOURCE_IN_USE' | undefined {
  return sqlState === UNIQUE_VIOLATION ? CONFLICT_OF_CONSTRAINT.get(constraint) : undefined;
}
