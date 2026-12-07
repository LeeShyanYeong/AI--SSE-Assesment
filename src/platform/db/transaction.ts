import { MAX_TRANSACTION_RETRIES, shouldRetryTransaction, sqlStateOf } from './retry.js';

export interface QueryResultLike<R> {
  readonly rows: R[];
  readonly rowCount: number | null;
}

/** Anything that runs a parameterised SQL statement: a pool or a client in a transaction. */
export interface Queryable {
  query<R = Record<string, unknown>>(text: string, values?: unknown[]): Promise<QueryResultLike<R>>;
}

export interface PoolClientLike extends Queryable {
  release(destroy?: boolean | Error): void;
}

export interface PoolLike {
  connect(): Promise<PoolClientLike>;
}

export interface TransactionOptions {
  /** Retries after 40P01 or 40001; three unless a test says otherwise. */
  readonly maxRetries?: number;
  /** Called before each retry, for logging. */
  readonly onRetry?: (retry: number, error: unknown) => void;
}

/** Retries made by withTransaction, per pool, by SQLSTATE. */
const retriesByPool = new WeakMap<PoolLike, Map<string, number>>();

/**
 * How many times withTransaction has retried a transaction on this pool, by
 * SQLSTATE (`40P01`, `40001`). A retry hides a deadlock from the caller, so
 * this is how a test or an operator sees that one happened (E-23, E-27). A
 * failure that was given up is not a retry and is not counted. Returns a copy.
 */
export function transactionRetries(pool: PoolLike): Record<string, number> {
  return Object.fromEntries(retriesByPool.get(pool) ?? []);
}

function recordRetry(pool: PoolLike, error: unknown): void {
  let counts = retriesByPool.get(pool);
  if (counts === undefined) {
    counts = new Map();
    retriesByPool.set(pool, counts);
  }
  const state = String(sqlStateOf(error));
  counts.set(state, (counts.get(state) ?? 0) + 1);
}

/**
 * Runs `work` in one transaction at READ COMMITTED (blueprint §5.5, §5.6). It
 * commits when `work` resolves and rolls back when it throws. A transaction
 * aborted by a deadlock or a serialisation failure runs again from the start,
 * at most `maxRetries` times; any other error, or the last retryable one, is
 * thrown to the caller.
 */
export async function withTransaction<T>(
  pool: PoolLike,
  work: (tx: Queryable) => Promise<T>,
  options: TransactionOptions = {},
): Promise<T> {
  const maxRetries = options.maxRetries ?? MAX_TRANSACTION_RETRIES;
  for (let retriesDone = 0; ; retriesDone += 1) {
    const client = await pool.connect();
    let clientBroken = false;
    try {
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      const result = await work(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        clientBroken = true;
      }
      if (!shouldRetryTransaction(error, retriesDone, maxRetries)) {
        throw error;
      }
      recordRetry(pool, error);
      options.onRetry?.(retriesDone + 1, error);
    } finally {
      client.release(clientBroken);
    }
  }
}
