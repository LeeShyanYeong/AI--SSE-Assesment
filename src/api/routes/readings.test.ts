/**
 * Flow B contract 9 at the HTTP edge: every rejected reading is logged once at
 * WARN as 'reading rejected' with its error code, and with its source ID,
 * event ID and measuredAt when the body carries them. This covers rejections
 * the framework makes before the handler runs (malformed or empty JSON, a
 * body that is too large, a wrong content type) and the 401 and 403 of the
 * Flow B diagram. No database: the ingestion module is a fake.
 */
import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { createTokenTable } from '../auth/index.js';
import type { IngestionModule, IngestionResult, Reading } from '../../modules/ingestion/index.js';
import { createLogger } from '../../platform/logging/index.js';
import { readingRoutes } from './readings.js';

const tokens = createTokenTable({
  tenantAToken: 'tenant-a-token',
  tenantBToken: 'tenant-b-token',
  gatewayToken: 'telemetry-gateway-token',
});

const GATEWAY = { authorization: 'Bearer telemetry-gateway-token' };
const OPERATOR = { authorization: 'Bearer tenant-a-token' };
const JSON_TYPE = { 'content-type': 'application/json' };

const VALID = { telemetrySourceId: 'S1', eventId: 'e1', measuredAt: '2026-01-15T18:08:00+08:00', powerWatts: 40_000 };

let app: FastifyInstance | undefined;
let chunks: string[] = [];
let received: Reading[] = [];

function lines(): Record<string, unknown>[] {
  return chunks
    .join('')
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

function rejections(): Record<string, unknown>[] {
  return lines().filter((line) => line.message === 'reading rejected');
}

async function start(answer: () => Promise<IngestionResult>): Promise<FastifyInstance> {
  chunks = [];
  received = [];
  const stream = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      chunks.push(chunk.toString());
      callback();
    },
  });
  const ingestion: IngestionModule = {
    ingest: async (reading) => {
      received.push(reading);
      return answer();
    },
  };
  app = await buildApp({
    logger: createLogger('info', stream),
    tokens,
    isReady: async () => true,
    plugins: [
      readingRoutes({ ingestion }),
      async (server) => {
        server.post('/probe/operator', { config: { auth: 'operator' } }, async () => ({}));
      },
    ],
  });
  return app;
}

const accept = async (): Promise<IngestionResult> => ({ outcome: 'ACCEPTED' });

afterEach(async () => {
  await app?.close();
  app = undefined;
});

describe('POST /telemetry/readings: a reading the framework refuses is logged at WARN (Flow B contract 9)', () => {
  it.each([
    ['malformed JSON', '{not json'],
    ['an empty JSON body', ''],
    ['JSON that is cut short', '{"telemetrySourceId":"S1",'],
  ])('logs %s from the gateway once at WARN with code INVALID_REQUEST', async (_name, payload) => {
    const server = await start(accept);
    const response = await server.inject({
      method: 'POST',
      url: '/telemetry/readings',
      headers: { ...GATEWAY, ...JSON_TYPE, 'x-request-id': 'req-1' },
      payload,
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'INVALID_REQUEST' });
    expect(received).toEqual([]);
    const logged = rejections();
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ level: 'warn', code: 'INVALID_REQUEST', reqId: 'req-1', principal: 'gateway' });
    expect(logged[0]).not.toHaveProperty('telemetrySourceId');
    expect(logged[0]).not.toHaveProperty('eventId');
    expect(logged[0]).not.toHaveProperty('measuredAt');
  });

  it('logs a body that is too large once at WARN with code INVALID_REQUEST', async () => {
    const server = await start(accept);
    const response = await server.inject({
      method: 'POST',
      url: '/telemetry/readings',
      headers: { ...GATEWAY, ...JSON_TYPE },
      payload: JSON.stringify({ ...VALID, padding: 'x'.repeat(1_100_000) }),
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ code: 'INVALID_REQUEST' });
    expect(received).toEqual([]);
    expect(rejections()).toEqual([expect.objectContaining({ level: 'warn', code: 'INVALID_REQUEST' })]);
  });

  it.each(['application/xml', 'text/plain'])(
    'logs a body sent as %s once at WARN with code INVALID_REQUEST',
    async (contentType) => {
      const server = await start(accept);
      const response = await server.inject({
        method: 'POST',
        url: '/telemetry/readings',
        headers: { ...GATEWAY, 'content-type': contentType },
        payload: JSON.stringify(VALID),
      });
      expect(response.statusCode).toBe(400);
      expect(response.json()).toMatchObject({ code: 'INVALID_REQUEST' });
      expect(received).toEqual([]);
      expect(rejections()).toEqual([expect.objectContaining({ level: 'warn', code: 'INVALID_REQUEST' })]);
    },
  );
});

describe('POST /telemetry/readings: 401 and 403 are rejections too (Flow B diagram)', () => {
  it.each([
    ['no token', 'UNAUTHENTICATED', {}, 401],
    ['an unknown token', 'UNAUTHENTICATED', { authorization: 'Bearer forged' }, 401],
    ['an operator token', 'FORBIDDEN', OPERATOR, 403],
  ] as const)('logs a reading sent with %s once at WARN with code %s', async (_name, code, headers, status) => {
    const server = await start(accept);
    const response = await server.inject({
      method: 'POST',
      url: '/telemetry/readings',
      headers: { ...headers, ...JSON_TYPE },
      payload: JSON.stringify(VALID),
    });
    expect(response.statusCode).toBe(status);
    expect(response.json()).toMatchObject({ code });
    expect(received).toEqual([]);
    expect(rejections()).toEqual([expect.objectContaining({ level: 'warn', code })]);
    expect(JSON.stringify(lines())).not.toContain('tenant-a-token');
  });
});

describe('POST /telemetry/readings: rejections the route decides are logged once, with the reading', () => {
  it('logs a payload that breaks a field rule once at WARN with the fields it carries', async () => {
    const server = await start(accept);
    const response = await server.inject({
      method: 'POST',
      url: '/telemetry/readings',
      headers: GATEWAY,
      payload: { ...VALID, powerWatts: -1 },
    });
    expect(response.statusCode).toBe(400);
    expect(received).toEqual([]);
    expect(rejections()).toEqual([
      expect.objectContaining({
        level: 'warn',
        code: 'INVALID_REQUEST',
        telemetrySourceId: 'S1',
        eventId: 'e1',
        measuredAt: '2026-01-15T18:08:00+08:00',
      }),
    ]);
  });

  it('shortens client text and leaves out a field that is not a string', async () => {
    const server = await start(accept);
    await server.inject({
      method: 'POST',
      url: '/telemetry/readings',
      headers: GATEWAY,
      payload: { telemetrySourceId: 'S'.repeat(300), eventId: 7, measuredAt: null, powerWatts: 1 },
    });
    const [logged] = rejections();
    expect(logged).toMatchObject({ level: 'warn', code: 'INVALID_REQUEST', telemetrySourceId: 'S'.repeat(128) });
    expect(logged).not.toHaveProperty('eventId');
    expect(logged).not.toHaveProperty('measuredAt');
  });

  it.each(['UNKNOWN_SOURCE', 'OUTSIDE_ASSIGNMENT_WINDOW', 'FUTURE_MEASUREMENT'] as const)(
    'logs a %s refusal once at WARN with measuredAt as the UTC instant',
    async (refusal) => {
      const server = await start(async () => ({ outcome: 'REJECTED', refusal }));
      const response = await server.inject({ method: 'POST', url: '/telemetry/readings', headers: GATEWAY, payload: VALID });
      expect(response.statusCode).toBe(422);
      expect(response.json()).toMatchObject({ code: refusal });
      expect(rejections()).toEqual([
        expect.objectContaining({
          level: 'warn',
          code: refusal,
          telemetrySourceId: 'S1',
          eventId: 'e1',
          measuredAt: '2026-01-15T10:08:00Z',
        }),
      ]);
    },
  );
});

describe('POST /telemetry/readings: what is not a rejection is not logged as one', () => {
  it('does not log an accepted reading or an identical duplicate', async () => {
    let next: IngestionResult = { outcome: 'ACCEPTED' };
    const server = await start(async () => next);
    const accepted = await server.inject({ method: 'POST', url: '/telemetry/readings', headers: GATEWAY, payload: VALID });
    next = { outcome: 'DUPLICATE', differences: [] };
    const duplicate = await server.inject({ method: 'POST', url: '/telemetry/readings', headers: GATEWAY, payload: VALID });
    expect([accepted.statusCode, duplicate.statusCode]).toEqual([201, 200]);
    expect(lines().filter((line) => line.level === 'warn')).toEqual([]);
  });

  it('logs a differing duplicate at WARN as a duplicate, not as a rejection (K-4.2)', async () => {
    const server = await start(async () => ({ outcome: 'DUPLICATE', differences: ['powerWatts'] }));
    const response = await server.inject({ method: 'POST', url: '/telemetry/readings', headers: GATEWAY, payload: VALID });
    expect(response.statusCode).toBe(200);
    expect(rejections()).toEqual([]);
    expect(lines().filter((line) => line.level === 'warn')).toEqual([
      expect.objectContaining({ differences: ['powerWatts'], measuredAt: '2026-01-15T10:08:00Z' }),
    ]);
  });

  it('does not log a rejection on another route as a rejected reading', async () => {
    const server = await start(accept);
    const response = await server.inject({ method: 'POST', url: '/probe/operator', headers: GATEWAY });
    expect(response.statusCode).toBe(403);
    expect(rejections()).toEqual([]);
  });

  it('logs a failure of the service at ERROR, not as a rejected reading', async () => {
    const server = await start(async () => {
      throw new Error('database gone');
    });
    const response = await server.inject({ method: 'POST', url: '/telemetry/readings', headers: GATEWAY, payload: VALID });
    expect(response.statusCode).toBe(500);
    expect(rejections()).toEqual([]);
    expect(lines().find((line) => line.level === 'error')).toMatchObject({ code: 'INTERNAL' });
  });
});
