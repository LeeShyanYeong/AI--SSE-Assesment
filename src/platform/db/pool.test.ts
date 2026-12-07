import { describe, expect, it } from 'vitest';
import pg from 'pg';
import { SESSION_OPTIONS, connectionConfig, createPool, typeParsers } from './pool.js';

const { builtins } = pg.types;

function parserFor(oid: Parameters<typeof typeParsers.getTypeParser>[0], format?: 'text' | 'binary'): (value: string) => unknown {
  return typeParsers.getTypeParser(oid, format) as (value: string) => unknown;
}

describe('connection settings', () => {
  it('sets the session time zone to UTC and ISO date output', () => {
    expect(SESSION_OPTIONS).toBe('-c TimeZone=UTC -c DateStyle=ISO');
    expect(connectionConfig('postgres://x/y')).toMatchObject({
      connectionString: 'postgres://x/y',
      options: SESSION_OPTIONS,
    });
  });

  it.each([
    ['timestamptz', builtins.TIMESTAMPTZ],
    ['timestamp', builtins.TIMESTAMP],
    ['date', builtins.DATE],
  ])('returns %s as text, never as Date', (_label, oid) => {
    expect(parserFor(oid, 'text')('2026-01-15 10:08:00.123456+00')).toBe(
      '2026-01-15 10:08:00.123456+00',
    );
  });

  it('keeps node-postgres parsers for other types', () => {
    expect(parserFor(builtins.INT4, 'text')('42')).toBe(42);
    expect(parserFor(builtins.INT8, 'text')('9007199254740993')).toBe('9007199254740993');
    expect(parserFor(builtins.BOOL)('t')).toBe(true);
  });

  it('creates a pool without connecting', async () => {
    const pool = createPool('postgres://user:pw@127.0.0.1:1/none', { max: 2 });
    expect(pool).toBeInstanceOf(pg.Pool);
    expect(pool.options.max).toBe(2);
    expect(pool.options.connectionTimeoutMillis).toBe(5_000);
    await pool.end();
  });
});
