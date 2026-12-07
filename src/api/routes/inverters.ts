/**
 * Operator endpoints of blueprint §8.1 for Flow A, Flow C (details, latest,
 * history) and Flow D (replace). Each route
 * parses and validates (400 before any lookup, §8.5 contract 5), calls one use
 * case with the tenant from the token, and maps the result. No rules here.
 */
import type { FastifyPluginAsync } from 'fastify';
import { operatorTenant } from '../app.js';
import { AppError } from '../errors/index.js';
import { identifier, requireValid, validateFields } from '../validation/index.js';
import type { AssetsModule } from '../../modules/assets/index.js';
import type { MonitoringModule } from '../../modules/monitoring/index.js';
import { formatInstant } from '../../platform/time/index.js';

export interface InverterRoutesDependencies {
  readonly assets: AssetsModule;
  readonly monitoring: MonitoringModule;
}

const OPERATOR = { config: { auth: 'operator' } } as const;

/** A path field (`plantId`, `assetId`) under the identifier rule of §8.2. */
function pathField(params: unknown, field: string): string {
  return requireValid(identifier(field, (params as Record<string, unknown>)[field]));
}

export function inverterRoutes(deps: InverterRoutesDependencies): FastifyPluginAsync {
  return async (app) => {
    /** Register an inverter (Flow A): 201 with Location, or 404/409. */
    app.post('/plants/:plantId/inverters', OPERATOR, async (request, reply) => {
      const tenantId = operatorTenant(request.principal);
      const plantId = pathField(request.params, 'plantId');
      const body = requireValid(
        validateFields(request.body, { assetId: identifier, telemetrySourceId: identifier }),
      );
      const result = await deps.assets.register({ tenantId, plantId, ...body });
      if (!result.ok) {
        throw new AppError(result.refusal);
      }
      const { asset } = result;
      request.log.info(
        { assetId: asset.assetId, plantId: asset.plantId, telemetrySourceId: asset.telemetrySourceId },
        'inverter registered',
      );
      return reply
        .status(201)
        .header('Location', `/inverters/${encodeURIComponent(asset.assetId)}`)
        .send({
          assetId: asset.assetId,
          plantId: asset.plantId,
          telemetrySourceId: asset.telemetrySourceId,
          assignedFrom: formatInstant(asset.assignedFrom),
        });
    });

    /** Asset details and assignment history: 200, or 404 outside the caller's tenant. */
    app.get('/inverters/:assetId', OPERATOR, async (request) => {
      const tenantId = operatorTenant(request.principal);
      const assetId = pathField(request.params, 'assetId');
      const details = await deps.assets.get(tenantId, assetId);
      if (details === undefined) {
        throw new AppError('NOT_FOUND');
      }
      return {
        assetId: details.assetId,
        plantId: details.plantId,
        telemetrySourceId: details.telemetrySourceId,
        registeredAt: formatInstant(details.registeredAt),
        assignments: details.assignments.map((window) => ({
          telemetrySourceId: window.telemetrySourceId,
          validFrom: formatInstant(window.validFrom),
          validTo: window.validTo === null ? null : formatInstant(window.validTo),
        })),
      };
    });

    /** Monitoring status (Flow C): 200, or 404 outside the caller's tenant. */
    app.get('/inverters/:assetId/latest', OPERATOR, async (request) => {
      const tenantId = operatorTenant(request.principal);
      const assetId = pathField(request.params, 'assetId');
      const latest = await deps.monitoring.latest(tenantId, assetId);
      if (latest === undefined) {
        throw new AppError('NOT_FOUND');
      }
      const { reading } = latest;
      return {
        assetId: latest.assetId,
        telemetrySourceId: latest.telemetrySourceId,
        powerKw: reading === null ? null : reading.powerKw,
        measuredAt: reading === null ? null : formatInstant(reading.measuredAt),
        status: latest.status,
        asOf: formatInstant(latest.asOf),
      };
    });

    /**
     * Replace the telemetry source (Flow D): 200, or 404 outside the caller's
     * tenant. Path and body are validated (400) before the asset is looked up.
     */
    app.post('/inverters/:assetId/replace', OPERATOR, async (request) => {
      const tenantId = operatorTenant(request.principal);
      const assetId = pathField(request.params, 'assetId');
      const { newTelemetrySourceId } = requireValid(
        validateFields(request.body, { newTelemetrySourceId: identifier }),
      );
      const result = await deps.assets.replace({ tenantId, assetId, newTelemetrySourceId });
      if (!result.ok) {
        throw new AppError(result.refusal);
      }
      const { replacement } = result;
      request.log.info(
        {
          assetId: replacement.assetId,
          previousTelemetrySourceId: replacement.previousTelemetrySourceId,
          telemetrySourceId: replacement.telemetrySourceId,
        },
        'telemetry source replaced',
      );
      return {
        assetId: replacement.assetId,
        previousTelemetrySourceId: replacement.previousTelemetrySourceId,
        telemetrySourceId: replacement.telemetrySourceId,
        replacedAt: formatInstant(replacement.replacedAt),
      };
    });

    /** Reading history, oldest first, from every source: 200, or 404 outside the caller's tenant. */
    app.get('/inverters/:assetId/history', OPERATOR, async (request) => {
      const tenantId = operatorTenant(request.principal);
      const assetId = pathField(request.params, 'assetId');
      const history = await deps.monitoring.history(tenantId, assetId);
      if (history === undefined) {
        throw new AppError('NOT_FOUND');
      }
      return {
        assetId: history.assetId,
        readings: history.readings.map((reading) => ({
          telemetrySourceId: reading.telemetrySourceId,
          eventId: reading.eventId,
          powerKw: reading.powerKw,
          measuredAt: formatInstant(reading.measuredAt),
          receivedAt: formatInstant(reading.receivedAt),
        })),
      };
    });
  };
}
