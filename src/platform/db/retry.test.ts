import { describe, expect, it } from 'vitest';
import {
  DEADLOCK_DETECTED,
  MAX_TRANSACTION_RETRIES,
  SERIALIZATION_FAILURE,
  isRetryableTransactionError,
  shouldRetryTransaction,
  sqlStateOf,
} from './retry.js';

const deadlock = Object.assign(new Error('deadlock detected'), { code: '40P01' });
const serialization = Object.assign(new Error('could not serialize access'), { code: '40001' });
const uniqueViolation = Object.assign(new Error('duplicate key'), { code: '23505' });

describe('retry policy (blueprint §5.6 contract 6)', () => {
  it('names the two SQLSTATEs and three retries', () => {
    expect(DEADLOCK_DETECTED).toBe('40P01');
    expect(SERIALIZATION_FAILURE).toBe('40001');
    expect(MAX_TRANSACTION_RETRIES).toBe(3);
  });

  it('reads the SQLSTATE of an error', () => {
    expect(sqlStateOf(deadlock)).toBe('40P01');
    expect(sqlStateOf({ code: 42 })).toBeUndefined();
    expect(sqlStateOf(new Error('x'))).toBeUndefined();
    expect(sqlStateOf(null)).toBeUndefined();
    expect(sqlStateOf('40P01')).toBeUndefined();
  });

  it('retries deadlocks and serialisation failures only', () => {
    expect(isRetryableTransactionError(deadlock)).toBe(true);
    expect(isRetryableTransactionError(serialization)).toBe(true);
    expect(isRetryableTransactionError(uniqueViolation)).toBe(false);
    expect(isRetryableTransactionError(new Error('x'))).toBe(false);
  });

  it('retries at most three times by default', () => {
    expect(shouldRetryTransaction(deadlock, 0)).toBe(true);
    expect(shouldRetryTransaction(deadlock, 2)).toBe(true);
    expect(shouldRetryTransaction(deadlock, 3)).toBe(false);
  });

  it('honours a given maximum', () => {
    expect(shouldRetryTransaction(serialization, 0, 1)).toBe(true);
    expect(shouldRetryTransaction(serialization, 1, 1)).toBe(false);
    expect(shouldRetryTransaction(serialization, 0, 0)).toBe(false);
  });

  it('never retries other errors', () => {
    expect(shouldRetryTransaction(uniqueViolation, 0)).toBe(false);
  });
});
