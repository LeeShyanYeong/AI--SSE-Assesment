/**
 * /_test/* exists only in the test profile (blueprint §8.4, §8.5 contract 4),
 * and GET /health follows the migrations (§8.1).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { transactionRetries } from '../../src/platform/db/index.js';
import { createLogger } from '../../src/platform/logging/index.js';
import { createServer, type Server } from '../../src/server.js';
import { createDatabase, testConfig } from './support/db.js';

const logger = createLogger('silent');

describe.each(['default', 'production', 'TEST', ''])('profile %j (not test)', (profile) => {
  let server: Server;

  beforeAll(async () => {
    const url = await createDatabase(`it_profile_${profile.toLowerCase() || 'empty'}`);
    server = await createServer(testConfig(url, profile), logger);
    await server.migrate();
  });

  afterAll(async () => {
    await server.close();
  });

  it.each([
    ['POST', '/_test/reset', undefined],
    ['PUT', '/_test/clock', { now: '2026-01-15T10:21:00Z' }],
    ['POST', '/_test/faults', { point: 'replacement.after-close-old' }],
  ] as const)('%s %s is 404 NOT_FOUND', async (method, url, payload) => {
    const response = await server.app.inject({ method, url, ...(payload ? { payload } : {}) });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ code: 'NOT_FOUND', message: 'Not found.' });
    expect(response.headers['x-request-id']).toBeTruthy();
  });

  it('uses the system clock, which cannot be pinned', () => {
    expect(server.clock.constructor.name).not.toBe('TestClock');
  });
});

describe('test profile', () => {
  let server: Server;
  let url: string;

  beforeAll(async () => {
    url = await createDatabase('it_profile_test');
    server = await createServer(testConfig(url, 'test'), logger, { migrationAttempts: 1 });
  });

  afterAll(async () => {
    await server.close();
  });

  it('answers GET /health with 503 UNAVAILABLE before migrations, 200 after', async () => {
    const before = await server.app.inject({ method: 'GET', url: '/health' });
    expect(before.statusCode).toBe(503);
    expect(before.json()).toEqual({ code: 'UNAVAILABLE', message: 'The service is not ready.' });
    await server.migrate();
    const after = await server.app.inject({ method: 'GET', url: '/health' });
    expect(after.statusCode).toBe(200);
  });

  it('pins the clock with PUT /_test/clock, and the clock does not tick', async () => {
    const response = await server.app.inject({
      method: 'PUT',
      url: '/_test/clock',
      payload: { now: '2026-01-15T18:21:00.1234567+08:00' },
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ now: '2026-01-15T10:21:00.123456Z' });
    expect(server.clock.now()).toBe(1_768_472_460_123_456n);
    expect(server.clock.now()).toBe(1_768_472_460_123_456n);
  });

  it('refuses a clock time without an offset with 400 INVALID_REQUEST', async () => {
    const response = await server.app.inject({
      method: 'PUT',
      url: '/_test/clock',
      payload: { now: '2026-01-15T10:21:00' },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      code: 'INVALID_REQUEST',
      message: 'now must be an ISO-8601 date-time with Z or a numeric offset.',
    });
  });

  it('arms a known fault and refuses an unknown one', async () => {
    const armed = await server.app.inject({
      method: 'POST',
      url: '/_test/faults',
      payload: { point: 'replacement.after-close-old' },
    });
    expect(armed.statusCode).toBe(204);
    const unknown = await server.app.inject({ method: 'POST', url: '/_test/faults', payload: { point: 'nope' } });
    expect(unknown.statusCode).toBe(400);
    expect(unknown.json()).toMatchObject({ code: 'INVALID_REQUEST' });
  });

  it('resets: truncates data, re-seeds, clears faults and releases the clock', async () => {
    await server.pool.query(
      `INSERT INTO inverter_assets (tenant_id, plant_id, asset_id, registered_at)
       VALUES ('tenant-a', 'P-A', 'A1', '2026-01-15T10:00:00Z')`,
    );
    await server.pool.query(`DELETE FROM plants WHERE plant_id = 'P-B'`);

    const response = await server.app.inject({ method: 'POST', url: '/_test/reset' });
    expect(response.statusCode).toBe(204);

    const assets = await server.pool.query('SELECT 1 FROM inverter_assets');
    expect(assets.rowCount).toBe(0);
    const plants = await server.pool.query('SELECT tenant_id, plant_id FROM plants ORDER BY tenant_id');
    expect(plants.rows).toEqual([
      { tenant_id: 'tenant-a', plant_id: 'P-A' },
      { tenant_id: 'tenant-b', plant_id: 'P-B' },
    ]);
    // Released: the clock follows system time again, so it is far from the pinned 2026-01-15.
    expect(server.clock.now()).not.toBe(1_768_472_460_123_456n);
    expect(() => {
      server.faults.check('replacement.after-close-old');
    }).not.toThrow();
  });

  it('resets while reads run, without a deadlock (X-7: tables locked in the order the requests lock them)', async () => {
    const operator = { authorization: 'Bearer tenant-a-token' };
    const register = async (): Promise<void> => {
      const registered = await server.app.inject({
        method: 'POST',
        url: '/plants/P-A/inverters',
        headers: operator,
        payload: { assetId: 'A1', telemetrySourceId: 'S1' },
      });
      expect(registered.statusCode).toBe(201);
    };
    await server.app.inject({ method: 'POST', url: '/_test/reset' });
    await register();
    const deadlocksBefore = transactionRetries(server.pool)['40P01'] ?? 0;
    let running = true;
    const failures: number[] = [];
    const readers = Array.from({ length: 20 }, async (_, worker) => {
      const paths = ['/inverters/A1/latest', '/inverters/A1/history', '/inverters/A1'];
      for (let i = worker; running; i += 1) {
        const response = await server.app.inject({ method: 'GET', url: paths[i % paths.length] ?? '', headers: operator });
        if (response.statusCode !== 200 && response.statusCode !== 404) {
          failures.push(response.statusCode);
        }
      }
    });
    const resets: number[] = [];
    for (let round = 0; round < 5; round += 1) {
      const reset = (await server.app.inject({ method: 'POST', url: '/_test/reset' })).statusCode;
      resets.push(reset);
      if (reset === 204) {
        await register();
      }
    }
    running = false;
    await Promise.all(readers);
    expect(resets).toEqual([204, 204, 204, 204, 204]);
    expect(failures).toEqual([]);
    expect(transactionRetries(server.pool)['40P01'] ?? 0).toBe(deadlocksBefore);
  });

  it('restarts identities on reset', async () => {
    await server.app.inject({ method: 'POST', url: '/_test/reset' });
    const { rows } = await server.pool.query<{ id: string }>(
      `INSERT INTO inverter_assets (tenant_id, plant_id, asset_id, registered_at)
       VALUES ('tenant-a', 'P-A', 'A1', '2026-01-15T10:00:00Z') RETURNING id`,
    );
    expect(rows[0]?.id).toBe('1');
  });
});
