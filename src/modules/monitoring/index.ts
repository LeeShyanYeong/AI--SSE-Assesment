/**
 * Monitoring, public interface (blueprint §4.3): latest and history. Read-only
 * SQL; freshness and watts-to-kilowatts are decided in domain/.
 */
import type { Clock } from '../../platform/clock/index.js';
import { withTransaction, type PoolLike } from '../../platform/db/index.js';
import type { Duration, Instant } from '../../platform/time/index.js';
import { freshnessOf, kilowattsOf, type MonitoringStatus } from './domain/monitoring.js';
import { findAssetId, findLatest, listHistory } from './repository.js';

export type { MonitoringStatus } from './domain/monitoring.js';

export interface MonitoringDependencies {
  /** Each use case runs its read-only queries in one transaction (§4.5 contract 8). */
  readonly pool: PoolLike;
  readonly clock: Clock;
  /** FRESHNESS_WINDOW (blueprint §9.3): five minutes. */
  readonly freshnessWindow: Duration;
}

export interface LatestReading {
  readonly assetId: string;
  /** The source of the active assignment. */
  readonly telemetrySourceId: string;
  /** The newest reading of the active source, or null (NO_READING). */
  readonly reading: { readonly powerKw: number; readonly measuredAt: Instant } | null;
  readonly status: MonitoringStatus;
  /** The clock time the status was computed at. */
  readonly asOf: Instant;
}

export interface HistoryReading {
  readonly telemetrySourceId: string;
  readonly eventId: string;
  readonly powerKw: number;
  readonly measuredAt: Instant;
  readonly receivedAt: Instant;
}

export interface History {
  readonly assetId: string;
  /** Oldest first, from every source the asset has had. */
  readonly readings: readonly HistoryReading[];
}

export interface MonitoringModule {
  /** Flow C: the latest reading of the active source; undefined outside the caller's tenant. */
  latest(tenantId: string, assetId: string): Promise<LatestReading | undefined>;
  /** Every reading of the asset, oldest first; undefined outside the caller's tenant. */
  history(tenantId: string, assetId: string): Promise<History | undefined>;
}

export function createMonitoringModule(deps: MonitoringDependencies): MonitoringModule {
  return {
    latest: (tenantId, assetId) =>
      withTransaction(deps.pool, async (tx): Promise<LatestReading | undefined> => {
        const row = await findLatest(tx, tenantId, assetId);
        if (row === undefined) {
          return undefined;
        }
        const asOf = deps.clock.now();
        return {
          assetId: row.assetId,
          telemetrySourceId: row.telemetrySourceId,
          reading:
            row.reading === null
              ? null
              : { powerKw: kilowattsOf(row.reading.powerWatts), measuredAt: row.reading.measuredAt },
          status: freshnessOf(row.reading?.measuredAt ?? null, asOf, deps.freshnessWindow),
          asOf,
        };
      }),

    history: (tenantId, assetId) =>
      withTransaction(deps.pool, async (tx): Promise<History | undefined> => {
        // Resolve the asset first (Flow C contract 5): an empty list then always
        // means an asset of the caller's tenant without readings. Both queries
        // run on the one transaction's connection.
        const storedAssetId = await findAssetId(tx, tenantId, assetId);
        if (storedAssetId === undefined) {
          return undefined;
        }
        const rows = await listHistory(tx, tenantId, storedAssetId);
        return {
          assetId: storedAssetId,
          readings: rows.map((row) => ({
            telemetrySourceId: row.telemetrySourceId,
            eventId: row.eventId,
            powerKw: kilowattsOf(row.powerWatts),
            measuredAt: row.measuredAt,
            receivedAt: row.receivedAt,
          })),
        };
      }),
  };
}
