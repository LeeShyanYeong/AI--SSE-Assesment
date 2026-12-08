/**
 * Asset Management SQL (blueprint §4.3, §5.4). Writes `inverter_assets` and
 * `telemetry_source_assignments`, the tables this module owns; reads `plants`.
 * Holds no rules: every decision is in domain/.
 */
import type { Queryable } from '../../platform/db/index.js';
import { formatInstant, parseDatabaseInstant, type Instant } from '../../platform/time/index.js';
import type { AssignmentWindow } from './domain/assignment.js';

/** An asset row of the caller's tenant. */
export interface AssetRow {
  /** The surrogate key, `inverter_assets.id` (int8 as text). */
  readonly pk: string;
  readonly assetId: string;
  readonly plantId: string;
  readonly registeredAt: Instant;
}

interface AssetDbRow {
  id: string;
  asset_id: string;
  plant_id: string;
  registered_at: string;
}

function assetRowOf(row: AssetDbRow | undefined): AssetRow | undefined {
  return row === undefined
    ? undefined
    : {
        pk: row.id,
        assetId: row.asset_id,
        plantId: row.plant_id,
        registeredAt: parseDatabaseInstant(row.registered_at),
      };
}

/** Whether the plant exists in the tenant (seeded data, blueprint A-7). */
export async function plantExists(tx: Queryable, tenantId: string, plantId: string): Promise<boolean> {
  const result = await tx.query(
    'SELECT 1 FROM plants WHERE tenant_id = $1 AND plant_id = $2',
    [tenantId, plantId],
  );
  return result.rows.length > 0;
}

/** Whether the asset ID already exists in the tenant. */
export async function assetIdTaken(tx: Queryable, tenantId: string, assetId: string): Promise<boolean> {
  const result = await tx.query(
    'SELECT 1 FROM inverter_assets WHERE tenant_id = $1 AND asset_id = $2',
    [tenantId, assetId],
  );
  return result.rows.length > 0;
}

/**
 * Whether the source has an active assignment, on any asset of any tenant:
 * source IDs are global (blueprint A-8), so this one query is deliberately not
 * tenant-scoped. A retired source has none (ADR-003, §5.4).
 */
export async function sourceInUse(tx: Queryable, telemetrySourceId: string): Promise<boolean> {
  const result = await tx.query(
    'SELECT 1 FROM telemetry_source_assignments WHERE telemetry_source_id = $1 AND valid_to IS NULL',
    [telemetrySourceId],
  );
  return result.rows.length > 0;
}

/** Inserts an asset and returns its surrogate key. */
export async function insertAsset(
  tx: Queryable,
  tenantId: string,
  plantId: string,
  assetId: string,
  registeredAt: Instant,
): Promise<string> {
  const result = await tx.query<{ id: string }>(
    `INSERT INTO inverter_assets (tenant_id, plant_id, asset_id, registered_at)
     VALUES ($1, $2, $3, $4)
     RETURNING id`,
    [tenantId, plantId, assetId, formatInstant(registeredAt)],
  );
  return firstRow(result.rows).id;
}

/** Inserts an assignment window of an asset. */
export async function insertAssignment(
  tx: Queryable,
  tenantId: string,
  assetPk: string,
  window: AssignmentWindow,
): Promise<void> {
  await tx.query(
    `INSERT INTO telemetry_source_assignments (tenant_id, asset_pk, telemetry_source_id, valid_from, valid_to)
     VALUES ($1, $2, $3, $4, $5)`,
    [
      tenantId,
      assetPk,
      window.telemetrySourceId,
      formatInstant(window.validFrom),
      window.validTo === null ? null : formatInstant(window.validTo),
    ],
  );
}

/** The asset with this ID in the caller's tenant, or undefined (blueprint §4.5 contract 5). */
export async function findAsset(
  tx: Queryable,
  tenantId: string,
  assetId: string,
): Promise<AssetRow | undefined> {
  const result = await tx.query<AssetDbRow>(
    `SELECT id, asset_id, plant_id, registered_at
     FROM inverter_assets
     WHERE tenant_id = $1 AND asset_id = $2`,
    [tenantId, assetId],
  );
  return assetRowOf(result.rows[0]);
}

/**
 * The asset with this ID in the caller's tenant, locked FOR NO KEY UPDATE
 * until the transaction ends (blueprint §5.5, Flow D step 1), or undefined.
 */
export async function lockAsset(tx: Queryable, tenantId: string, assetId: string): Promise<AssetRow | undefined> {
  const result = await tx.query<AssetDbRow>(
    `SELECT id, asset_id, plant_id, registered_at
     FROM inverter_assets
     WHERE tenant_id = $1 AND asset_id = $2
     FOR NO KEY UPDATE`,
    [tenantId, assetId],
  );
  return assetRowOf(result.rows[0]);
}

/** Every assignment window of an asset of the tenant, oldest first. */
export async function listAssignments(
  tx: Queryable,
  tenantId: string,
  assetPk: string,
): Promise<AssignmentWindow[]> {
  const result = await tx.query<{ telemetry_source_id: string; valid_from: string; valid_to: string | null }>(
    `SELECT telemetry_source_id, valid_from, valid_to
     FROM telemetry_source_assignments
     WHERE tenant_id = $1 AND asset_pk = $2
     ORDER BY valid_from, id`,
    [tenantId, assetPk],
  );
  return result.rows.map((row) => ({
    telemetrySourceId: row.telemetry_source_id,
    validFrom: parseDatabaseInstant(row.valid_from),
    validTo: row.valid_to === null ? null : parseDatabaseInstant(row.valid_to),
  }));
}

/** A source's assignment row, as ingestion needs it to store a reading. */
export interface AssignmentRow {
  /** `telemetry_source_assignments.id` (int8 as text). */
  readonly id: string;
  readonly tenantId: string;
  /** `inverter_assets.id` of the assigned asset (int8 as text). */
  readonly assetPk: string;
  readonly telemetrySourceId: string;
  readonly validFrom: Instant;
  readonly validTo: Instant | null;
}

/**
 * Every assignment of the source, oldest first, locked FOR SHARE until the
 * caller's transaction ends (blueprint §5.4, §5.5): many readings share the
 * rows, a replacement waits for them. Source IDs are global, so the rows can
 * belong to several assets and tenants: one row per window, a single row
 * unless the source was retired and assigned again (ADR-003). Empty when the
 * source was never assigned.
 */
export async function lockAssignmentsOfSource(
  tx: Queryable,
  telemetrySourceId: string,
): Promise<AssignmentRow[]> {
  const result = await tx.query<{
    id: string;
    tenant_id: string;
    asset_pk: string;
    valid_from: string;
    valid_to: string | null;
  }>(
    `SELECT id, tenant_id, asset_pk, valid_from, valid_to
     FROM telemetry_source_assignments
     WHERE telemetry_source_id = $1
     ORDER BY valid_from, id
     FOR SHARE`,
    [telemetrySourceId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    tenantId: row.tenant_id,
    assetPk: row.asset_pk,
    telemetrySourceId,
    validFrom: parseDatabaseInstant(row.valid_from),
    validTo: row.valid_to === null ? null : parseDatabaseInstant(row.valid_to),
  }));
}

/** The active assignment of an asset, as a replacement needs it. */
export interface ActiveAssignmentRow {
  /** `telemetry_source_assignments.id` (int8 as text). */
  readonly id: string;
  readonly window: AssignmentWindow;
}

/**
 * The asset's active assignment, locked FOR NO KEY UPDATE until the transaction
 * ends (blueprint §5.4, §5.5, Flow D step 2). Taken after the asset lock; waits
 * for ingestion in flight, which holds the row FOR SHARE.
 */
export async function lockActiveAssignment(
  tx: Queryable,
  tenantId: string,
  assetPk: string,
): Promise<ActiveAssignmentRow | undefined> {
  const result = await tx.query<{ id: string; telemetry_source_id: string; valid_from: string }>(
    `SELECT id, telemetry_source_id, valid_from
     FROM telemetry_source_assignments
     WHERE tenant_id = $1 AND asset_pk = $2 AND valid_to IS NULL
     FOR NO KEY UPDATE`,
    [tenantId, assetPk],
  );
  const row = result.rows[0];
  return row === undefined
    ? undefined
    : {
        id: row.id,
        window: {
          telemetrySourceId: row.telemetry_source_id,
          validFrom: parseDatabaseInstant(row.valid_from),
          validTo: null,
        },
      };
}

/**
 * The newest `measured_at` of the readings stored under an assignment, or null
 * when there are none. The one read Asset Management makes of
 * `telemetry_readings` (§4.3): the replacement conflict check (Flow D
 * contract 3). The comparison with `T` is the domain's.
 */
export async function newestMeasuredAtOfAssignment(
  tx: Queryable,
  tenantId: string,
  assignmentId: string,
): Promise<Instant | null> {
  const result = await tx.query<{ newest: string | null }>(
    `SELECT max(measured_at) AS newest
     FROM telemetry_readings
     WHERE tenant_id = $1 AND assignment_id = $2`,
    [tenantId, assignmentId],
  );
  const newest = firstRow(result.rows).newest;
  return newest === null ? null : parseDatabaseInstant(newest);
}

/** Closes an assignment window: `valid_to = T` (Flow D, §5.4). */
export async function closeAssignment(
  tx: Queryable,
  tenantId: string,
  assignmentId: string,
  validTo: Instant,
): Promise<void> {
  await tx.query(
    `UPDATE telemetry_source_assignments
     SET valid_to = $3
     WHERE tenant_id = $1 AND id = $2`,
    [tenantId, assignmentId, formatInstant(validTo)],
  );
}

function firstRow<R>(rows: readonly R[]): R {
  const [row] = rows;
  if (row === undefined) {
    throw new Error('Expected the statement to return a row.');
  }
  return row;
}
