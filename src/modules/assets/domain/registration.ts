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
  /**
   * The source has an active assignment, on any asset of any tenant (blueprint
   * A-8). A retired source is not in use and may be assigned again (ADR-003).
   */
  readonly sourceInUse: boolean;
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
  if (facts.sourceInUse) {
    return { ok: false, refusal: 'SOURCE_IN_USE' };
  }
  return { ok: true };
}

/** SQLSTATE of a unique-constraint violation. */
export const UNIQUE_VIOLATION = '23505';

/** `UNIQUE (tenant_id, asset_id)` on `inverter_assets` (blueprint §5.2), as PostgreSQL names it. */
export const ASSET_ID_UNIQUE_CONSTRAINT = 'inverter_assets_tenant_id_asset_id_key';

/** SQLSTATE of an exclusion-constraint violation. */
export const EXCLUSION_VIOLATION = '23P01';

/**
 * `ux_one_active_source` on `telemetry_source_assignments` (blueprint §5.2):
 * a source is active on one asset at most.
 */
export const ONE_ACTIVE_SOURCE_INDEX = 'ux_one_active_source';

/**
 * `ex_source_windows` on `telemetry_source_assignments` (blueprint §5.2): the
 * windows of one source never overlap.
 */
export const SOURCE_WINDOWS_CONSTRAINT = 'ex_source_windows';

/** A 409 code that a constraint violation stands for. */
export type ConstraintConflict = 'ASSET_ID_TAKEN' | 'SOURCE_IN_USE';

/** Each constraint with the SQLSTATE of its violation and the 409 code of its pre-check. */
const CONFLICTS: readonly {
  readonly sqlState: string;
  readonly constraint: string;
  readonly conflict: ConstraintConflict;
}[] = [
  { sqlState: UNIQUE_VIOLATION, constraint: ASSET_ID_UNIQUE_CONSTRAINT, conflict: 'ASSET_ID_TAKEN' },
  { sqlState: UNIQUE_VIOLATION, constraint: ONE_ACTIVE_SOURCE_INDEX, conflict: 'SOURCE_IN_USE' },
  { sqlState: EXCLUSION_VIOLATION, constraint: SOURCE_WINDOWS_CONSTRAINT, conflict: 'SOURCE_IN_USE' },
];

/**
 * The 409 code of a constraint violation (Flow A contract 3, Flow D
 * contract 8): the same code the pre-check gives. A source claimed by a
 * concurrent request breaks `ux_one_active_source`; a new window that would
 * start inside an earlier window of its source (the clock moved backwards)
 * breaks `ex_source_windows`. Any other failure maps to nothing and stays an
 * unexpected error.
 */
export function constraintConflictOf(
  sqlState: string | undefined,
  constraint: string | undefined,
): ConstraintConflict | undefined {
  return CONFLICTS.find((known) => known.sqlState === sqlState && known.constraint === constraint)?.conflict;
}
