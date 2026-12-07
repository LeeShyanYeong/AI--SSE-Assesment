/**
 * Telemetry Ingestion, public interface (blueprint §4.3):
 * `ingest(reading) -> ACCEPTED | DUPLICATE | Rejected(code)`.
 */
import { ingestReading, type IngestionDependencies, type IngestionResult, type Reading } from './application.js';

export type { IngestionDependencies, IngestionResult, Reading } from './application.js';
export type { IngestionRefusal } from './domain/ingestion.js';

export interface IngestionModule {
  /** Flow B: store one reading once, or say why not. */
  ingest(reading: Reading): Promise<IngestionResult>;
}

export function createIngestionModule(deps: IngestionDependencies): IngestionModule {
  return {
    ingest: (reading) => ingestReading(deps, reading),
  };
}
