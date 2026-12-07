import { describe, expect, it } from 'vitest';
import type { Clock } from '../../platform/clock/index.js';
import type { PoolClientLike, PoolLike } from '../../platform/db/index.js';
import { MICROS_PER_MINUTE, parseInstant, type Instant } from '../../platform/time/index.js';
import { createMonitoringModule } from './index.js';

/**
 * A fake pool, no database: it answers each statement from `answer` and
 * records, per connection, every statement and whether it was released.
 */
function fakePool(answer: (text: string) => Record<string, unknown>[]) {
  const connections: { statements: string[]; released: boolean }[] = [];
  const pool: PoolLike = {
    connect: async () => {
      const connection = { statements: [] as string[], released: false };
      connections.push(connection);
      const client: PoolClientLike = {
        query: (async (text: string) => {
          connection.statements.push(text);
          const rows = answer(text);
          return { rows, rowCount: rows.length };
        }) as PoolClientLike['query'],
        release: () => {
          connection.released = true;
        },
      };
      return client;
    },
  };
  return { pool, connections };
}

function at(text: string): Instant {
  const instant = parseInstant(text);
  if (instant === undefined) {
    throw new Error('Bad instant in test: ' + text);
  }
  return instant;
}

const NOW = at('2026-01-01T12:00:00Z');
const clock: Clock = { now: () => NOW };
const FIVE_MINUTES = 5n * MICROS_PER_MINUTE;

const isAssetLookup = (text: string): boolean => text.startsWith('SELECT asset_id FROM inverter_assets');
const isHistory = (text: string): boolean => text.includes('FROM telemetry_readings r');
const isLatest = (text: string): boolean => text.includes('LEFT JOIN LATERAL');

const TRANSACTION_CONTROL = new Set(['BEGIN ISOLATION LEVEL READ COMMITTED', 'COMMIT', 'ROLLBACK']);
const dataStatements = (statements: readonly string[]): string[] =>
  statements.filter((text) => !TRANSACTION_CONTROL.has(text));

describe('monitoring use cases run in one transaction each (§4.5 contract 8)', () => {
  it('history runs the asset lookup and the history query on one connection, inside BEGIN ... COMMIT', async () => {
    const { pool, connections } = fakePool((text) => {
      if (isAssetLookup(text)) {
        return [{ asset_id: 'INV-1' }];
      }
      if (isHistory(text)) {
        return [
          {
            telemetry_source_id: 'SRC-1',
            event_id: 'e-1',
            power_watts: '1500',
            measured_at: '2026-01-01 11:59:00.000001+00',
            received_at: '2026-01-01 11:59:01+00',
          },
        ];
      }
      return [];
    });
    const monitoring = createMonitoringModule({ pool, clock, freshnessWindow: FIVE_MINUTES });

    const history = await monitoring.history('tenant-a', 'INV-1');

    expect(history).toEqual({
      assetId: 'INV-1',
      readings: [
        {
          telemetrySourceId: 'SRC-1',
          eventId: 'e-1',
          powerKw: 1.5,
          measuredAt: at('2026-01-01T11:59:00.000001Z'),
          receivedAt: at('2026-01-01T11:59:01Z'),
        },
      ],
    });
    expect(connections).toHaveLength(1);
    const [connection] = connections;
    expect(connection?.released).toBe(true);
    const statements = connection?.statements ?? [];
    expect(statements[0]).toBe('BEGIN ISOLATION LEVEL READ COMMITTED');
    expect(statements.at(-1)).toBe('COMMIT');
    expect(dataStatements(statements).map((text) => (isAssetLookup(text) ? 'asset' : isHistory(text) ? 'history' : text))).toEqual([
      'asset',
      'history',
    ]);
  });

  it('history of an asset outside the tenant is undefined, commits, and never reads readings', async () => {
    const { pool, connections } = fakePool(() => []);
    const monitoring = createMonitoringModule({ pool, clock, freshnessWindow: FIVE_MINUTES });

    expect(await monitoring.history('tenant-b', 'INV-1')).toBeUndefined();
    expect(connections).toHaveLength(1);
    const statements = connections[0]?.statements ?? [];
    expect(statements[0]).toBe('BEGIN ISOLATION LEVEL READ COMMITTED');
    expect(statements.at(-1)).toBe('COMMIT');
    expect(statements.some(isHistory)).toBe(false);
  });

  it('latest runs its query inside BEGIN ... COMMIT and computes freshness at the clock time', async () => {
    const { pool, connections } = fakePool((text) =>
      isLatest(text)
        ? [{ asset_id: 'INV-1', telemetry_source_id: 'SRC-2', power_watts: '2500', measured_at: '2026-01-01 11:55:00+00' }]
        : [],
    );
    const monitoring = createMonitoringModule({ pool, clock, freshnessWindow: FIVE_MINUTES });

    expect(await monitoring.latest('tenant-a', 'INV-1')).toEqual({
      assetId: 'INV-1',
      telemetrySourceId: 'SRC-2',
      reading: { powerKw: 2.5, measuredAt: at('2026-01-01T11:55:00Z') },
      status: 'FRESH',
      asOf: NOW,
    });
    expect(connections).toHaveLength(1);
    const statements = connections[0]?.statements ?? [];
    expect(statements[0]).toBe('BEGIN ISOLATION LEVEL READ COMMITTED');
    expect(statements.at(-1)).toBe('COMMIT');
    expect(dataStatements(statements)).toHaveLength(1);
    expect(connections[0]?.released).toBe(true);
  });

  it('latest of an asset outside the tenant is undefined and commits', async () => {
    const { pool, connections } = fakePool(() => []);
    const monitoring = createMonitoringModule({ pool, clock, freshnessWindow: FIVE_MINUTES });

    expect(await monitoring.latest('tenant-b', 'INV-1')).toBeUndefined();
    expect(connections[0]?.statements.at(-1)).toBe('COMMIT');
  });
});
