import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isLocalHost, planProxy } from './proxy.mjs';

const config = {
  appOrigin: 'http://localhost:8080',
  tenantTokens: { 'tenant-a': 'token-a', 'tenant-b': 'token-b' },
  gatewayToken: 'token-gw',
};

const plan = (method, url, tenant = 'tenant-a') =>
  planProxy({ method, url, headers: tenant === null ? {} : { 'x-ui-tenant': tenant } }, config);

test('operator endpoints carry the token of the named tenant', () => {
  assert.deepEqual(plan('GET', '/api/inverters/A1/latest'), {
    forward: true,
    target: 'http://localhost:8080/inverters/A1/latest',
    token: 'token-a',
  });
  assert.equal(plan('GET', '/api/inverters/A1', 'tenant-b').token, 'token-b');
  assert.equal(plan('GET', '/api/inverters/A1/history').token, 'token-a');
  assert.equal(plan('POST', '/api/inverters/A1/replace').token, 'token-a');
  assert.equal(plan('POST', '/api/plants/P-A/inverters').token, 'token-a');
});

test('ingestion carries the gateway token and health carries none', () => {
  assert.equal(plan('POST', '/api/telemetry/readings', 'tenant-b').token, 'token-gw');
  assert.equal(plan('GET', '/api/health').token, null);
});

test('a request without a known tenant header is refused', () => {
  assert.equal(plan('GET', '/api/inverters/A1', null).status, 400);
  assert.equal(plan('GET', '/api/inverters/A1', 'tenant-c').status, 400);
  assert.equal(plan('GET', '/api/inverters/A1', 'constructor').status, 400);
  assert.equal(plan('GET', '/api/health', null).status, 400);
});

test('paths outside blueprint §8.1 are not forwarded', () => {
  assert.equal(plan('POST', '/api/_test/reset').status, 404);
  assert.equal(plan('GET', '/api/').status, 404);
  assert.equal(plan('GET', '/api/inverters/A1/latest/extra').status, 404);
});

test('a path is judged after normalisation', () => {
  assert.equal(plan('POST', '/api/inverters/../_test/reset').status, 404);
  assert.equal(plan('POST', '/api/inverters/%2e%2e/_test/reset').status, 404);
  assert.equal(plan('GET', '/api//evil.example/inverters/A1').status, 404);
  assert.equal(plan('GET', '/api/\\\\evil.example/inverters/A1').status, 404);
});

test('an encoded slash stays inside its path segment', () => {
  const result = plan('GET', '/api/inverters/..%2F_test');
  assert.equal(result.target, 'http://localhost:8080/inverters/..%2F_test');
});

test('the query string is forwarded', () => {
  assert.equal(
    plan('GET', '/api/inverters/A1/history?x=1').target,
    'http://localhost:8080/inverters/A1/history?x=1',
  );
});

test('the wrong method is refused', () => {
  assert.equal(plan('DELETE', '/api/inverters/A1').status, 405);
  assert.equal(plan('GET', '/api/telemetry/readings').status, 405);
  assert.equal(plan('POST', '/api/health').status, 405);
});

test('isLocalHost accepts this machine only', () => {
  assert.equal(isLocalHost('localhost:8081'), true);
  assert.equal(isLocalHost('127.0.0.1:8081'), true);
  assert.equal(isLocalHost('[::1]:8081'), true);
  assert.equal(isLocalHost('localhost'), true);
  assert.equal(isLocalHost('evil.example:8081'), false);
  assert.equal(isLocalHost('localhost.evil.example'), false);
  assert.equal(isLocalHost(''), false);
  assert.equal(isLocalHost(undefined), false);
});
