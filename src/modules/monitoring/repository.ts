/**
 * Monitoring SQL (blueprint §4.3, §5.4): read-only queries on assets,
 * assignments and readings. Writes nothing.
 */
import type { Queryable } from '../../platform/db/index.js';
import { parseDatabaseInstant, type Instant } from '../../platform/time/index.js';

/** A stored reading's payload. */
export interface StoredReading {
  readonly powerWatts: bigint;
  readonly measuredAt: Instant;
}

/** An asset of the caller's tenant, its active source and that source's newest reading. */
export interface LatestRow {
  readonly assetId: string;
  readonly telemetrySourceId: string;
  /** Null when the active assignment has no reading. */
  readonly reading: StoredReading | null;
}

/** One reading of an asset's history. */
export interface HistoryRow {
  readonly telemetrySourceId: string;
  readonly eventId: string;
  readonly powerWatts: bigint;
  readonly measuredAt: Instant;
  readonly receivedAt: Instant;
}

/**
 * The asset in the caller's tenant, its active source (`valid_to IS NULL`) and
 * the newest reading of that assignment only, by `measured_at`, then
 * `received_at`, then `id` (§5.4, Flow C contract 1, K-4.5). Undefined when
 * the asset is not in the tenant.
 */
export async function findLatest(db: Queryable, tenantId: string, assetId: string): Promise<LatestRow | undefined> {
  const result = await db.query<{
    asset_id: string;
    telemetry_source_id: string;
    power_watts: string | null;
    measured_at: string | null;
  }>(
    `SELECT x.asset_id, a.telemetry_source_id, r.power_watts, r.measured_at
     FROM inverter_assets x
     JOIN telemetry_source_assignments a ON a.asset_pk = x.id AND a.valid_to IS NULL
     LEFT JOIN LATERAL (
       SELECT power_watts, measured_at FROM telemetry_readings
       WHERE assignment_id = a.id
       ORDER BY measured_at DESC, received_at DESC, id DESC
       LIMIT 1) r ON TRUE
     WHERE x.tenant_id = $1 AND x.asset_id = $2`,
    [tenantId, assetId],
  );
  const row = result.rows[0];
  if (row === undefined) {
    return undefined;
  }
  return {
    assetId: row.asset_id,
    telemetrySourceId: row.telemetry_source_id,
    reading:
      row.power_watts === null || row.measured_at === null
        ? null
        : { powerWatts: BigInt(row.power_watts), measuredAt: parseDatabaseInstant(row.measured_at) },
  };
}

/** The asset ID as stored, when the asset is in the caller's tenant (Flow C contract 5). */
export async function findAssetId(db: Queryable, tenantId: string, assetId: string): Promise<string | undefined> {
  const result = await db.query<{ asset_id: string }>(
    'SELECT asset_id FROM inverter_assets WHERE tenant_id = $1 AND asset_id = $2',
    [tenantId, assetId],
  );
  return result.rows[0]?.asset_id;
}

/**
 * Every reading of the asset from every source, oldest first by `measured_at`,
 * then `received_at`, then `id` (§5.4, Flow C contract 4).
 */
export async function listHistory(db: Queryable, tenantId: string, assetId: string): Promise<HistoryRow[]> {
  const result = await db.query<{
    telemetry_source_id: string;
    event_id: string;
    power_watts: string;
    measured_at: string;
    received_at: string;
  }>(
    `SELECT r.telemetry_source_id, r.event_id, r.power_watts, r.measured_at, r.received_at
     FROM telemetry_readings r
     JOIN inverter_assets x ON x.id = r.asset_pk
     WHERE x.tenant_id = $1 AND x.asset_id = $2
     ORDER BY r.measured_at, r.received_at, r.id`,
    [tenantId, assetId],
  );
  return result.rows.map((row) => ({
    telemetrySourceId: row.telemetry_source_id,
    eventId: row.event_id,
    powerWatts: BigInt(row.power_watts),
    measuredAt: parseDatabaseInstant(row.measured_at),
    receivedAt: parseDatabaseInstant(row.received_at),
  }));
}
