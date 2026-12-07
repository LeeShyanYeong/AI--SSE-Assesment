import { describe, expect, it, vi } from 'vitest';
import {
  transactionRetries,
  withTransaction,
  type PoolClientLike,
  type PoolLike,
  type Queryable,
} from './transaction.js';

/** A fake pool that records every statement and every release; no database. */
function fakePool(options: { failRollback?: boolean; failOn?: (text: string) => Error | undefined } = {}) {
  const statements: string[] = [];
  const releases: (boolean | Error | undefined)[] = [];
  let connections = 0;
  const pool: PoolLike = {
    connect: async () => {
      connections += 1;
      const client: PoolClientLike = {
        query: async (text: string) => {
          statements.push(text);
          if (text === 'ROLLBACK' && options.failRollback === true) {
            throw new Error('connection lost');
          }
          const failure = options.failOn?.(text);
          if (failure !== undefined) {
            throw failure;
          }
          return { rows: [], rowCount: 0 };
        },
        release: (destroy) => {
          releases.push(destroy);
        },
      };
      return client;
    },
  };
  return { pool, statements, releases, connections: () => connections };
}

const deadlock = (): Error => Object.assign(new Error('deadlock detected'), { code: '40P01' });

describe('withTransaction', () => {
  it('runs the work at READ COMMITTED and commits', async () => {
    const { pool, statements, releases } = fakePool();
    const result = await withTransaction(pool, async (tx: Queryable) => {
      await tx.query('SELECT 1');
      return 'done';
    });
    expect(result).toBe('done');
    expect(statements).toEqual(['BEGIN ISOLATION LEVEL READ COMMITTED', 'SELECT 1', 'COMMIT']);
    expect(releases).toEqual([false]);
  });

  it('rolls back and rethrows a failure that is not retryable', async () => {
    const { pool, statements, releases } = fakePool();
    const failure = Object.assign(new Error('duplicate key'), { code: '23505' });
    await expect(
      withTransaction(pool, async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(statements).toEqual(['BEGIN ISOLATION LEVEL READ COMMITTED', 'ROLLBACK']);
    expect(releases).toEqual([false]);
  });

  it('retries a deadlock and succeeds', async () => {
    const { pool, statements, connections } = fakePool();
    const onRetry = vi.fn();
    let calls = 0;
    const result = await withTransaction(
      pool,
      async () => {
        calls += 1;
        if (calls === 1) {
          throw deadlock();
        }
        return calls;
      },
      { onRetry },
    );
    expect(result).toBe(2);
    expect(connections()).toBe(2);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledWith(1, expect.objectContaining({ code: '40P01' }));
    expect(statements).toEqual([
      'BEGIN ISOLATION LEVEL READ COMMITTED',
      'ROLLBACK',
      'BEGIN ISOLATION LEVEL READ COMMITTED',
      'COMMIT',
    ]);
  });

  it('gives up after three retries, four attempts in all', async () => {
    const { pool, connections } = fakePool();
    const onRetry = vi.fn();
    const work = vi.fn(async () => {
      throw deadlock();
    });
    await expect(withTransaction(pool, work, { onRetry })).rejects.toMatchObject({ code: '40P01' });
    expect(work).toHaveBeenCalledTimes(4);
    expect(connections()).toBe(4);
    expect(onRetry.mock.calls.map(([retry]) => retry as number)).toEqual([1, 2, 3]);
  });

  it('retries a serialisation failure raised at COMMIT', async () => {
    let commits = 0;
    const { pool } = fakePool({
      failOn: (text) => {
        if (text === 'COMMIT') {
          commits += 1;
          return commits === 1 ? Object.assign(new Error('serialize'), { code: '40001' }) : undefined;
        }
        return undefined;
      },
    });
    await expect(withTransaction(pool, async () => 'ok')).resolves.toBe('ok');
    expect(commits).toBe(2);
  });

  it('honours a smaller maximum', async () => {
    const { pool } = fakePool();
    const work = vi.fn(async () => {
      throw deadlock();
    });
    await expect(withTransaction(pool, work, { maxRetries: 0 })).rejects.toMatchObject({
      code: '40P01',
    });
    expect(work).toHaveBeenCalledTimes(1);
  });

  it('destroys a client whose rollback failed and still reports the original error', async () => {
    const { pool, releases } = fakePool({ failRollback: true });
    const failure = new Error('original');
    await expect(
      withTransaction(pool, async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);
    expect(releases).toEqual([true]);
  });
});

describe('transactionRetries (E-23, E-27: a retried deadlock is visible)', () => {
  const serialisation = (): Error => Object.assign(new Error('could not serialize'), { code: '40001' });

  it('is empty for a pool that never retried, including after a failure that is not retryable', async () => {
    const { pool } = fakePool();
    expect(transactionRetries(pool)).toEqual({});
    await withTransaction(pool, async () => 'ok');
    await expect(
      withTransaction(pool, async () => {
        throw Object.assign(new Error('duplicate key'), { code: '23505' });
      }),
    ).rejects.toMatchObject({ code: '23505' });
    expect(transactionRetries(pool)).toEqual({});
  });

  it('counts each retry by SQLSTATE, but not the last failure that is given up', async () => {
    const { pool } = fakePool();
    let calls = 0;
    await withTransaction(pool, async () => {
      calls += 1;
      if (calls === 1) {
        throw deadlock();
      }
      if (calls === 2) {
        throw serialisation();
      }
      return calls;
    });
    expect(transactionRetries(pool)).toEqual({ '40P01': 1, '40001': 1 });
    await expect(
      withTransaction(pool, async () => {
        throw deadlock();
      }),
    ).rejects.toMatchObject({ code: '40P01' });
    expect(transactionRetries(pool)).toEqual({ '40P01': 4, '40001': 1 });
  });

  it('keeps the counts of each pool apart and returns a copy', async () => {
    const first = fakePool();
    const second = fakePool();
    let calls = 0;
    await withTransaction(first.pool, async () => {
      calls += 1;
      if (calls === 1) {
        throw deadlock();
      }
    });
    const counts = transactionRetries(first.pool);
    counts['40P01'] = 99;
    expect(transactionRetries(first.pool)).toEqual({ '40P01': 1 });
    expect(transactionRetries(second.pool)).toEqual({});
  });
});
