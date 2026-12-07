import type { FastifyPluginAsync } from 'fastify';
import { AppError } from '../errors/index.js';

export interface HealthDependencies {
  readonly isReady: () => Promise<boolean>;
}

/**
 * GET /health (blueprint §8.1): open to anyone. 200 once the database is
 * reachable and migrations are applied, 503 UNAVAILABLE before.
 */
export function healthRoutes(deps: HealthDependencies): FastifyPluginAsync {
  return async (app) => {
    app.get('/health', async () => {
      if (!(await deps.isReady())) {
        throw new AppError('UNAVAILABLE');
      }
      return { status: 'UP' };
    });
  };
}
