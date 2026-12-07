/**
 * Test-support API (blueprint §8.4). Registered only when APP_PROFILE=test;
 * in any other profile /_test/* is 404. These endpoints need no token.
 */
import type { FastifyPluginAsync } from 'fastify';
import {
  isoInstant,
  requireValid,
  validateFields,
  type FieldRule,
} from '../api/validation/index.js';
import { withTransaction, type PoolLike } from '../platform/db/index.js';
import type { TestClock } from '../platform/clock/index.js';
import { FAULT_POINTS, isFaultPoint, type FaultPoint, type FaultSwitch } from '../platform/faults/index.js';
import { formatInstant } from '../platform/time/index.js';

export interface TestSupportDependencies {
  readonly pool: PoolLike;
  readonly clock: TestClock;
  readonly faults: FaultSwitch;
  /** The seed migration's SQL: tenants and plants. */
  readonly seedSql: string;
}

/**
 * Every table, parents first: the order in which the business transactions
 * take their table locks (plants, then assets, then assignments, then
 * readings; tenants are never touched at run time). Reset locks them all in
 * this order before TRUNCATE, which on its own would lock them children
 * first, against that order, and deadlock with a request in flight (X-7).
 */
const ALL_TABLES = [
  'tenants',
  'plants',
  'inverter_assets',
  'telemetry_source_assignments',
  'telemetry_readings',
] as const;

const faultPoint: FieldRule<FaultPoint> = (field, value) =>
  isFaultPoint(value)
    ? { ok: true, value }
    : { ok: false, message: `${field} must be one of: ${FAULT_POINTS.join(', ')}.` };

export function testSupportRoutes(deps: TestSupportDependencies): FastifyPluginAsync {
  return async (app) => {
    /** Truncate data, re-seed tenants and plants, clear faults, release the clock. */
    app.post('/_test/reset', async (request, reply) => {
      await withTransaction(deps.pool, async (tx) => {
        await tx.query(`LOCK TABLE ${ALL_TABLES.join(', ')} IN ACCESS EXCLUSIVE MODE`);
        await tx.query(`TRUNCATE ${ALL_TABLES.join(', ')} RESTART IDENTITY`);
        await tx.query(deps.seedSql);
      });
      deps.faults.clear();
      deps.clock.release();
      request.log.info('test support: data reset, faults cleared, clock released');
      return reply.status(204).send();
    });

    /** Pin the clock at an instant until it is pinned again or reset. */
    app.put('/_test/clock', async (request) => {
      const { now } = requireValid(validateFields(request.body, { now: isoInstant }));
      deps.clock.pin(now);
      const formatted = formatInstant(now);
      request.log.info({ now: formatted }, 'test support: clock pinned');
      return { now: formatted };
    });

    /** Arm a one-shot fault. */
    app.post('/_test/faults', async (request, reply) => {
      const { point } = requireValid(validateFields(request.body, { point: faultPoint }));
      deps.faults.arm(point);
      request.log.info({ point }, 'test support: fault armed');
      return reply.status(204).send();
    });
  };
}
