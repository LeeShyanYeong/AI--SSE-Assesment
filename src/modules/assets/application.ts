/**
 * Asset Management use cases (blueprint Flow A). Each runs in one transaction
 * opened here (§4.5 contract 8): fetch, ask domain/ for the decision, store.
 */
import type { Clock } from '../../platform/clock/index.js';
import { sqlStateOf, withTransaction, type PoolLike, type Queryable } from '../../platform/db/index.js';
import { noFaults, type Faults } from '../../platform/faults/index.js';
import type { Instant } from '../../platform/time/index.js';
import {
  activeAssignmentOf,
  firstAssignment,
  windowContaining,
  type AssignmentWindow,
} from './domain/assignment.js';
import { constraintConflictOf, decideRegistration, type RegistrationRefusal } from './domain/registration.js';
import {
  decideReplacementInstant,
  decideReplacementTarget,
  replaceWindows,
  replacementConflictOf,
  type ReplacementRefusal,
} from './domain/replacement.js';
import {
  assetIdTaken,
  closeAssignment,
  findAsset,
  insertAsset,
  insertAssignment,
  listAssignments,
  lockActiveAssignment,
  lockAsset,
  lockAssignmentsOfSource,
  newestMeasuredAtOfAssignment,
  plantExists,
  sourceInUse,
} from './repository.js';

export type { ReplacementRefusal } from './domain/replacement.js';

export interface AssetsDependencies {
  readonly pool: PoolLike;
  readonly clock: Clock;
  /** Fault points of the test profile (§8.4, E-13); none elsewhere. */
  readonly faults?: Faults;
}

export interface RegistrationRequest {
  readonly tenantId: string;
  readonly plantId: string;
  readonly assetId: string;
  readonly telemetrySourceId: string;
}

export interface RegisteredAsset {
  readonly assetId: string;
  readonly plantId: string;
  readonly telemetrySourceId: string;
  readonly assignedFrom: Instant;
}

export type RegistrationResult =
  | { readonly ok: true; readonly asset: RegisteredAsset }
  | { readonly ok: false; readonly refusal: RegistrationRefusal };

export interface AssetDetails {
  readonly assetId: string;
  readonly plantId: string;
  /** The source of the active assignment. */
  readonly telemetrySourceId: string;
  readonly registeredAt: Instant;
  /** Every window, oldest first. */
  readonly assignments: readonly AssignmentWindow[];
}

/** The constraint a database error names, if any. */
function constraintOf(error: unknown): string | undefined {
  const constraint = (error as { constraint?: unknown } | null | undefined)?.constraint;
  return typeof constraint === 'string' ? constraint : undefined;
}

/** The constraint conflict a failed transaction lost, if that is what failed. */
function conflictOf(error: unknown): RegistrationRefusal | undefined {
  return constraintConflictOf(sqlStateOf(error), constraintOf(error));
}

/**
 * Registers an inverter: the asset and its first assignment [now, open) in one
 * transaction (Flow A contract 1). The source must not be in use; a retired
 * source is accepted (contract 2). A concurrent request that wins the race
 * leaves a constraint violation, which maps to the pre-check's 409 code
 * (contract 3).
 */
export async function registerInverter(
  deps: AssetsDependencies,
  request: RegistrationRequest,
): Promise<RegistrationResult> {
  const { tenantId, plantId, assetId, telemetrySourceId } = request;
  try {
    return await withTransaction(deps.pool, async (tx): Promise<RegistrationResult> => {
      const decision = decideRegistration({
        plantInTenant: await plantExists(tx, tenantId, plantId),
        assetIdTaken: await assetIdTaken(tx, tenantId, assetId),
        sourceInUse: await sourceInUse(tx, telemetrySourceId),
      });
      if (!decision.ok) {
        return decision;
      }
      const window = firstAssignment(telemetrySourceId, deps.clock.now());
      const assetPk = await insertAsset(tx, tenantId, plantId, assetId, window.validFrom);
      await insertAssignment(tx, tenantId, assetPk, window);
      return { ok: true, asset: { assetId, plantId, telemetrySourceId, assignedFrom: window.validFrom } };
    });
  } catch (error) {
    const refusal = conflictOf(error);
    if (refusal === undefined) {
      throw error;
    }
    return { ok: false, refusal };
  }
}

export interface ReplacementRequest {
  readonly tenantId: string;
  readonly assetId: string;
  readonly newTelemetrySourceId: string;
}

/** A completed replacement (blueprint §8.2 "Replace"). */
export interface Replacement {
  readonly assetId: string;
  readonly previousTelemetrySourceId: string;
  readonly telemetrySourceId: string;
  readonly replacedAt: Instant;
}

export type ReplacementResult =
  | { readonly ok: true; readonly replacement: Replacement }
  | { readonly ok: false; readonly refusal: ReplacementRefusal };

/**
 * Flow D: replaces the telemetry source of an asset of the caller's tenant in
 * one READ COMMITTED transaction (contract 1), locks in the order of §5.5:
 *
 * 1. the asset row FOR NO KEY UPDATE, in the caller's tenant (404 outside it);
 * 2. new source not in use, on any asset of any tenant (409 SOURCE_IN_USE);
 *    a retired source is accepted (contract 9);
 * 3. the active assignment row FOR NO KEY UPDATE, then `T = clock.now()`
 *    (contract 2);
 * 4. `T` after the window start and no old reading at or after `T`
 *    (409 REPLACEMENT_CONFLICT);
 * 5. close the old window at `T`, open the new one at `T`.
 *
 * Every refusal returns before any write, and every failure rolls back, so a
 * denied, rejected or failed replacement changes nothing (contract 5). A
 * constraint violation on the new source, lost to a concurrent request or
 * from a window that would overlap an earlier one of that source, maps to
 * SOURCE_IN_USE (contract 8). A transaction aborted with 40P01/40001 is
 * retried by withTransaction and reads `T` again.
 */
export async function replaceSource(
  deps: AssetsDependencies,
  request: ReplacementRequest,
): Promise<ReplacementResult> {
  const { tenantId, assetId, newTelemetrySourceId } = request;
  const faults = deps.faults ?? noFaults;
  try {
    return await withTransaction(deps.pool, async (tx): Promise<ReplacementResult> => {
      const asset = await lockAsset(tx, tenantId, assetId);
      const target = decideReplacementTarget({
        assetInTenant: asset !== undefined,
        newSourceInUse: asset !== undefined && (await sourceInUse(tx, newTelemetrySourceId)),
      });
      if (!target.ok) {
        return target;
      }
      if (asset === undefined) {
        throw new Error('A replacement of a missing asset passed the target check.');
      }
      const active = await lockActiveAssignment(tx, tenantId, asset.pk);
      if (active === undefined) {
        throw new Error(`Asset ${assetId} has no active assignment.`);
      }
      const replacedAt = deps.clock.now();
      const instant = decideReplacementInstant({
        activeValidFrom: active.window.validFrom,
        replacedAt,
        newestOldMeasuredAt: await newestMeasuredAtOfAssignment(tx, tenantId, active.id),
      });
      if (!instant.ok) {
        return instant;
      }
      const { closed, opened } = replaceWindows(active.window, newTelemetrySourceId, replacedAt);
      await closeAssignment(tx, tenantId, active.id, replacedAt);
      faults.check('replacement.after-close-old');
      await insertAssignment(tx, tenantId, asset.pk, opened);
      return {
        ok: true,
        replacement: {
          assetId: asset.assetId,
          previousTelemetrySourceId: closed.telemetrySourceId,
          telemetrySourceId: opened.telemetrySourceId,
          replacedAt,
        },
      };
    });
  } catch (error) {
    const refusal = replacementConflictOf(sqlStateOf(error), constraintOf(error));
    if (refusal === undefined) {
      throw error;
    }
    return { ok: false, refusal };
  }
}

/**
 * What a reading of a known source resolves to (blueprint §4.3
 * `resolveAssignment`): the assignment whose window holds the reading's
 * `measuredAt` (K-1, half-open), or the fact that no window of the source does.
 */
export type ResolvedAssignment =
  | { readonly containsMeasuredAt: false }
  | {
      readonly containsMeasuredAt: true;
      /** `telemetry_source_assignments.id`. */
      readonly assignmentId: string;
      readonly tenantId: string;
      /** `inverter_assets.id` of the assigned asset. */
      readonly assetPk: string;
      readonly telemetrySourceId: string;
    };

/**
 * The source's assignments, locked FOR SHARE in the caller's transaction, and
 * the one whose window holds `measuredAt` (Flow B contracts 1 and 2). A
 * retired source that was assigned again has several windows, on one asset or
 * on several; they never overlap, so at most one holds the reading (ADR-003).
 * Undefined when the source was never assigned. Ingestion never queries the
 * assignment table itself (§4.3).
 */
export async function resolveAssignment(
  tx: Queryable,
  telemetrySourceId: string,
  measuredAt: Instant,
): Promise<ResolvedAssignment | undefined> {
  const rows = await lockAssignmentsOfSource(tx, telemetrySourceId);
  if (rows.length === 0) {
    return undefined;
  }
  const row = windowContaining(rows, measuredAt);
  if (row === undefined) {
    return { containsMeasuredAt: false };
  }
  return {
    containsMeasuredAt: true,
    assignmentId: row.id,
    tenantId: row.tenantId,
    assetPk: row.assetPk,
    telemetrySourceId: row.telemetrySourceId,
  };
}

/** The asset and every assignment window, or undefined outside the caller's tenant. */
export async function assetDetails(
  deps: AssetsDependencies,
  tenantId: string,
  assetId: string,
): Promise<AssetDetails | undefined> {
  return withTransaction(deps.pool, async (tx) => {
    const asset = await findAsset(tx, tenantId, assetId);
    if (asset === undefined) {
      return undefined;
    }
    const assignments = await listAssignments(tx, tenantId, asset.pk);
    const active = activeAssignmentOf(assignments);
    if (active === undefined) {
      throw new Error(`Asset ${assetId} has no active assignment.`);
    }
    return {
      assetId: asset.assetId,
      plantId: asset.plantId,
      telemetrySourceId: active.telemetrySourceId,
      registeredAt: asset.registeredAt,
      assignments,
    };
  });
}
