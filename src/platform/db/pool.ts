import pg from 'pg';

/** The date and time types that must reach the app as text. */
const TEXT_TYPES: ReadonlySet<number> = new Set([
  pg.types.builtins.TIMESTAMPTZ,
  pg.types.builtins.TIMESTAMP,
  pg.types.builtins.DATE,
]);

const asText = (value: string): string => value;

/**
 * Session settings of every connection: time zone UTC (blueprint §5.6
 * contract 2) and ISO date output, so `timestamptz` text is always
 * `YYYY-MM-DD HH:MM:SS[.ffffff]+00`.
 */
export const SESSION_OPTIONS = '-c TimeZone=UTC -c DateStyle=ISO';

/**
 * Type parsers for a pool: `timestamptz` and the other date types stay text,
 * so instants never pass through JavaScript `Date`. `bigint` (int8) stays text
 * as node-postgres does by default.
 */
export const typeParsers: pg.CustomTypesConfig = {
  getTypeParser: (oid, format) =>
    TEXT_TYPES.has(oid) ? asText : (pg.types.getTypeParser(oid, format) as unknown),
};

export interface PoolSettings {
  readonly max?: number;
  readonly connectionTimeoutMillis?: number;
}

/** The connection settings shared by the pool and the migration runner. */
export function connectionConfig(connectionString: string): pg.ClientConfig {
  return { connectionString, options: SESSION_OPTIONS, types: typeParsers };
}

export function createPool(connectionString: string, settings: PoolSettings = {}): pg.Pool {
  return new pg.Pool({
    ...connectionConfig(connectionString),
    max: settings.max ?? 10,
    connectionTimeoutMillis: settings.connectionTimeoutMillis ?? 5_000,
  });
}
