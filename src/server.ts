/**
 * Start-up wiring: the one place that decides the profile, builds the clock,
 * the pool and the app, and registers /_test/* in the test profile only.
 */
import { setTimeout as delay } from 'node:timers/promises';
import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import type pg from 'pg';
import { buildApp } from './api/app.js';
import { createTokenTable } from './api/auth/index.js';
import { inverterRoutes } from './api/routes/inverters.js';
import { readingRoutes } from './api/routes/readings.js';
import { isTestProfile, type AppConfig } from './config.js';
import { createAssetsModule } from './modules/assets/index.js';
import { createIngestionModule } from './modules/ingestion/index.js';
import { createMonitoringModule } from './modules/monitoring/index.js';
import { TestClock, systemClock, type Clock } from './platform/clock/index.js';
import { createPool, migrate, readSeedSql } from './platform/db/index.js';
import { FaultSwitch, noFaults, type Faults } from './platform/faults/index.js';
import type { Logger } from './platform/logging/index.js';
import { testSupportRoutes } from './testsupport/index.js';

export interface ServerOptions {
  /** Migration attempts while the database is unreachable. */
  readonly migrationAttempts?: number;
  readonly migrationRetryDelayMs?: number;
}

export interface Server {
  readonly app: FastifyInstance;
  readonly pool: pg.Pool;
  readonly clock: Clock;
  readonly faults: Faults;
  /** Applies pending migrations; GET /health is 503 until this resolves. */
  migrate(): Promise<void>;
  /** Stops the HTTP server and closes the pool. */
  close(): Promise<void>;
}

async function databaseReachable(pool: pg.Pool): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch {
    return false;
  }
}

export async function createServer(
  config: AppConfig,
  logger: Logger,
  options: ServerOptions = {},
): Promise<Server> {
  const pool = createPool(config.databaseUrl);
  pool.on('error', (error) => {
    logger.error({ err: error }, 'idle database connection failed');
  });

  const testProfile = isTestProfile(config);
  const testClock = testProfile ? new TestClock(systemClock()) : undefined;
  const faultSwitch = testProfile ? new FaultSwitch() : undefined;
  const clock: Clock = testClock ?? systemClock();
  const faults: Faults = faultSwitch ?? noFaults;

  let migrated = false;
  const assets = createAssetsModule({ pool, clock, faults });
  const plugins: FastifyPluginAsync[] = [
    inverterRoutes({
      assets,
      monitoring: createMonitoringModule({ pool, clock, freshnessWindow: config.freshnessWindow }),
    }),
    readingRoutes({
      ingestion: createIngestionModule({ pool, clock, assets, maxFutureSkew: config.maxFutureSkew }),
    }),
  ];
  if (testClock !== undefined && faultSwitch !== undefined) {
    plugins.push(
      testSupportRoutes({ pool, clock: testClock, faults: faultSwitch, seedSql: await readSeedSql() }),
    );
  }

  const app = await buildApp({
    logger,
    tokens: createTokenTable(config.tokens),
    isReady: async () => migrated && (await databaseReachable(pool)),
    plugins,
  });

  logger.info({ profile: config.profile }, `active profile: ${config.profile}`);
  if (testProfile) {
    logger.warn('test profile: /_test/* and the settable clock are enabled; never use it in production');
  }

  const attempts = options.migrationAttempts ?? 30;
  const retryDelayMs = options.migrationRetryDelayMs ?? 1_000;

  return {
    app,
    pool,
    clock,
    faults,
    async migrate() {
      for (let attempt = 1; ; attempt += 1) {
        try {
          const applied = await migrate(config.databaseUrl, {
            info: (message) => logger.debug(message),
            warn: (message) => logger.warn(message),
            error: (message) => logger.error(message),
          });
          migrated = true;
          logger.info({ applied }, `migrations applied (${applied.length} new)`);
          return;
        } catch (error) {
          if (attempt >= attempts) {
            throw error;
          }
          logger.warn({ err: error, attempt }, 'migrations failed; retrying');
          await delay(retryDelayMs);
        }
      }
    },
    async close() {
      await app.close();
      await pool.end();
    },
  };
}
