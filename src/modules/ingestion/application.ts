/**
 * Telemetry Ingestion use case (blueprint Flow B). One READ COMMITTED
 * transaction: resolve and lock the source's assignments (FOR SHARE, through
 * Asset Management), read the clock, ask domain/ for the decision, insert once.
 */
import type { AssignmentResolver } from '../assets/index.js';
import type { Clock } from '../../platform/clock/index.js';
import { withTransaction, type PoolLike } from '../../platform/db/index.js';
import type { Duration, Instant } from '../../platform/time/index.js';
import { decideIngestion, duplicateDifferences, type IngestionRefusal } from './domain/ingestion.js';
import { findStoredReading, insertReading } from './repository.js';

export interface IngestionDependencies {
  readonly pool: PoolLike;
  readonly clock: Clock;
  readonly assets: AssignmentResolver;
  /** MAX_FUTURE_SKEW (blueprint §9.3): 30 s. */
  readonly maxFutureSkew: Duration;
}

/** A validated reading from the gateway (§8.2). */
export interface Reading {
  readonly telemetrySourceId: string;
  readonly eventId: string;
  readonly measuredAt: Instant;
  readonly powerWatts: bigint;
}

export type IngestionResult =
  | { readonly outcome: 'ACCEPTED' }
  /** `differences` names the payload fields in which the refused copy differs from the stored row. */
  | { readonly outcome: 'DUPLICATE'; readonly differences: readonly string[] }
  | { readonly outcome: 'REJECTED'; readonly refusal: IngestionRefusal };

/**
 * Flow B. A rejected reading is not stored; a duplicate leaves the stored row
 * unchanged (contract 4); a deadlock or serialisation failure reruns the whole
 * transaction, so the decision is always made against the committed window.
 */
export async function ingestReading(deps: IngestionDependencies, reading: Reading): Promise<IngestionResult> {
  return withTransaction(deps.pool, async (tx): Promise<IngestionResult> => {
    const assignment = await deps.assets.resolveAssignment(tx, reading.telemetrySourceId, reading.measuredAt);
    const now = deps.clock.now();
    const decision = decideIngestion({
      sourceKnown: assignment !== undefined,
      insideWindow: assignment?.containsMeasuredAt === true,
      measuredAt: reading.measuredAt,
      now,
      maxFutureSkew: deps.maxFutureSkew,
    });
    if (!decision.ok) {
      return { outcome: 'REJECTED', refusal: decision.refusal };
    }
    if (assignment === undefined || !assignment.containsMeasuredAt) {
      throw new Error('An accepted reading must have an assignment.');
    }
    const inserted = await insertReading(tx, {
      tenantId: assignment.tenantId,
      assetPk: assignment.assetPk,
      assignmentId: assignment.assignmentId,
      telemetrySourceId: reading.telemetrySourceId,
      eventId: reading.eventId,
      measuredAt: reading.measuredAt,
      receivedAt: now,
      powerWatts: reading.powerWatts,
    });
    if (inserted) {
      return { outcome: 'ACCEPTED' };
    }
    const stored = await findStoredReading(tx, reading.telemetrySourceId, reading.eventId);
    return { outcome: 'DUPLICATE', differences: stored === undefined ? [] : duplicateDifferences(stored, reading) };
  });
}
