/**
 * Retry policy of blueprint §5.6 contract 6: a transaction PostgreSQL aborts
 * with 40P01 (deadlock) or 40001 (serialisation failure) is retried, at most
 * three times, before it becomes 500 INTERNAL.
 */

export const DEADLOCK_DETECTED = '40P01';
export const SERIALIZATION_FAILURE = '40001';
export const MAX_TRANSACTION_RETRIES = 3;

/** The SQLSTATE of a PostgreSQL error, or undefined. */
export function sqlStateOf(error: unknown): string | undefined {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const { code } = error;
    return typeof code === 'string' ? code : undefined;
  }
  return undefined;
}

export function isRetryableTransactionError(error: unknown): boolean {
  const state = sqlStateOf(error);
  return state === DEADLOCK_DETECTED || state === SERIALIZATION_FAILURE;
}

/**
 * Whether to run the transaction again after it failed with `error`, given
 * how many retries have already been made.
 */
export function shouldRetryTransaction(
  error: unknown,
  retriesDone: number,
  maxRetries: number = MAX_TRANSACTION_RETRIES,
): boolean {
  return isRetryableTransactionError(error) && retriesDone < maxRetries;
}
