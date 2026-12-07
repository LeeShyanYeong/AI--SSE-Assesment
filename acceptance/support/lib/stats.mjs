// Latency statistics for the @performance steps.

/** 95th percentile by the nearest-rank method: the smallest value with at least 95% of values at or below it. */
export function p95(values) {
  if (!Array.isArray(values) || values.length === 0) {
    throw new Error('No timed requests to compute a p95 from; the previous step must time its requests.');
  }
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil(0.95 * sorted.length);
  return sorted[rank - 1];
}
