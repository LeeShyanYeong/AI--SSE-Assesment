/**
 * The gateway endpoint of blueprint §8.1: `POST /telemetry/readings` (Flow B).
 * The gate admits the gateway identity only (403 for an operator, §4.5
 * contract 4); the payload is validated (400) before any lookup; the
 * ingestion use case decides. Every rejected reading is logged at WARN with
 * its source ID, event ID, measuredAt and error code (Flow B contract 9).
 *
 * The WARN line is written by one onError hook scoped to this route, so it
 * covers every rejection: the 401 and 403 of the gate, a body the framework
 * refuses before the handler runs (malformed or empty JSON, too large, wrong
 * content type), a field-rule failure, and the 422 refusals. A rejection
 * without a parsed body has no source, event or measuredAt to log; its level
 * and code are still logged. A failure of the service (5xx) is not a rejected
 * reading: the shared error handler logs it.
 */
import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { AppError, toErrorResponse } from '../errors/index.js';
import { identifier, isoInstant, powerWatts, requireValid, validateFields } from '../validation/index.js';
import type { IngestionModule } from '../../modules/ingestion/index.js';
import { formatInstant } from '../../platform/time/index.js';

export interface ReadingRoutesDependencies {
  readonly ingestion: IngestionModule;
}

const GATEWAY = { config: { auth: 'gateway' } } as const;

const READING_RULES = {
  telemetrySourceId: identifier,
  eventId: identifier,
  measuredAt: isoInstant,
  powerWatts,
} as const;

/** Longest client text copied into a log line. */
const LOGGED_TEXT_LENGTH = 128;

/** A field of an unvalidated body, for the log: strings only, shortened. */
function loggedField(body: unknown, field: string): string | undefined {
  const value =
    typeof body === 'object' && body !== null ? (body as Record<string, unknown>)[field] : undefined;
  return typeof value === 'string' ? value.slice(0, LOGGED_TEXT_LENGTH) : undefined;
}

interface LoggedReading {
  readonly telemetrySourceId?: string | undefined;
  readonly eventId?: string | undefined;
  readonly measuredAt?: string | undefined;
}

/** The reading as the client sent it, for a rejection before validation succeeded. */
function sentReading(body: unknown): LoggedReading {
  return {
    telemetrySourceId: loggedField(body, 'telemetrySourceId'),
    eventId: loggedField(body, 'eventId'),
    measuredAt: loggedField(body, 'measuredAt'),
  };
}

export function readingRoutes(deps: ReadingRoutesDependencies): FastifyPluginAsync {
  return async (app) => {
    /** The validated reading of a request the use case refused, in the form it is logged. */
    const refused = new WeakMap<FastifyRequest, LoggedReading>();

    app.addHook('onError', async (request, _reply, error) => {
      const { status, body } = toErrorResponse(error);
      if (status >= 500) {
        return;
      }
      const reading = refused.get(request) ?? sentReading(request.body);
      request.log.warn({ ...reading, code: body.code }, 'reading rejected');
    });

    app.post('/telemetry/readings', GATEWAY, async (request, reply) => {
      const reading = requireValid(validateFields(request.body, READING_RULES));
      const { telemetrySourceId, eventId, measuredAt, powerWatts: watts } = reading;
      const result = await deps.ingestion.ingest({ telemetrySourceId, eventId, measuredAt, powerWatts: watts });
      const logged = { telemetrySourceId, eventId, measuredAt: formatInstant(measuredAt) };
      switch (result.outcome) {
        case 'REJECTED':
          refused.set(request, logged);
          throw new AppError(result.refusal);
        case 'DUPLICATE':
          if (result.differences.length > 0) {
            request.log.warn(
              // At most 10^12, so exact as a JSON number in the log line.
              { ...logged, powerWatts: Number(watts), differences: result.differences },
              'duplicate reading differs from the stored one; the stored reading is kept',
            );
          }
          return reply.status(200).send({ result: 'DUPLICATE', telemetrySourceId, eventId });
        case 'ACCEPTED':
          return reply.status(201).send({ result: 'ACCEPTED', telemetrySourceId, eventId });
      }
    });
  };
}
