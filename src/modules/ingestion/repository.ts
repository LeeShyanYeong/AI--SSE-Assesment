/**
 * Telemetry Ingestion SQL (blueprint §4.3, §5.4). Writes `telemetry_readings`,
 * the one table this module owns. Holds no rules: every decision is in domain/.
 */
import type { Queryable } from '../../platform/db/index.js';
import { formatInstant, parseDatabaseInstant, type Instant } from '../../platform/time/index.js';
import type { ReadingPayload } from './domain/ingestion.js';

export interface NewReading {
  readonly tenantId: string;
  readonly assetPk: string;
  readonly assignmentId: string;
  readonly telemetrySourceId: string;
  readonly eventId: string;
  readonly measuredAt: Instant;
  readonly receivedAt: Instant;
  readonly powerWatts: bigint;
}

/**
 * Inserts the reading once (§5.4, ADR-004): the unique key
 * `(telemetry_source_id, event_id)` decides, never a read before the write.
 * True when this call stored the row, false when the key already existed.
 */
export async function insertReading(tx: Queryable, reading: NewReading): Promise<boolean> {
  const result = await tx.query<{ id: string }>(
    `INSERT INTO telemetry_readings (tenant_id, asset_pk, assignment_id, telemetry_source_id,
                                     event_id, measured_at, received_at, power_watts)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (telemetry_source_id, event_id) DO NOTHING
     RETURNING id`,
    [
      reading.tenantId,
      reading.assetPk,
      reading.assignmentId,
      reading.telemetrySourceId,
      reading.eventId,
      formatInstant(reading.measuredAt),
      formatInstant(reading.receivedAt),
      reading.powerWatts.toString(),
    ],
  );
  return result.rows.length > 0;
}

/**
 * The stored payload of a reading, read after a duplicate was refused by the
 * unique key, only to log how the duplicate differs (K-4.2).
 */
export async function findStoredReading(
  tx: Queryable,
  telemetrySourceId: string,
  eventId: string,
): Promise<ReadingPayload | undefined> {
  const result = await tx.query<{ measured_at: string; power_watts: string }>(
    `SELECT measured_at, power_watts
     FROM telemetry_readings
     WHERE telemetry_source_id = $1 AND event_id = $2`,
    [telemetrySourceId, eventId],
  );
  const row = result.rows[0];
  return row === undefined
    ? undefined
    : { measuredAt: parseDatabaseInstant(row.measured_at), powerWatts: BigInt(row.power_watts) };
}
