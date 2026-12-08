import assert from 'node:assert/strict';
import { test } from 'node:test';
import { UsageError, parseConfig } from './config.mjs';

test('defaults match blueprint §9.3', () => {
  assert.deepEqual(parseConfig([], {}), {
    help: false,
    port: 8081,
    appOrigin: 'http://localhost:8080',
    tenantTokens: { 'tenant-a': 'tenant-a-token', 'tenant-b': 'tenant-b-token' },
    gatewayToken: 'telemetry-gateway-token',
  });
});

test('the environment sets the port, the app URL and the tokens', () => {
  const config = parseConfig([], {
    UI_PORT: '9000',
    APP_BASE_URL: 'http://127.0.0.1:8090/',
    TENANT_A_TOKEN: 'a',
    TENANT_B_TOKEN: 'b',
    GATEWAY_TOKEN: 'g',
  });
  assert.equal(config.port, 9000);
  assert.equal(config.appOrigin, 'http://127.0.0.1:8090');
  assert.deepEqual(config.tenantTokens, { 'tenant-a': 'a', 'tenant-b': 'b' });
  assert.equal(config.gatewayToken, 'g');
});

test('a flag wins over the environment, in both spellings', () => {
  const env = { UI_PORT: '9000', APP_BASE_URL: 'http://localhost:1' };
  assert.equal(parseConfig(['--port', '9001'], env).port, 9001);
  assert.equal(parseConfig(['--port=9002'], env).port, 9002);
  assert.equal(parseConfig(['--app-url=http://app:8080'], env).appOrigin, 'http://app:8080');
});

test('--help is reported', () => {
  assert.equal(parseConfig(['--help'], {}).help, true);
});

test('invalid input is a usage error', () => {
  assert.throws(() => parseConfig(['--port', '0'], {}), UsageError);
  assert.throws(() => parseConfig(['--port', '70000'], {}), UsageError);
  assert.throws(() => parseConfig(['--port', 'abc'], {}), UsageError);
  assert.throws(() => parseConfig(['--port'], {}), UsageError);
  assert.throws(() => parseConfig(['--app-url', 'not a url'], {}), UsageError);
  assert.throws(() => parseConfig(['--app-url', 'ftp://localhost'], {}), UsageError);
  assert.throws(() => parseConfig(['--nope'], {}), UsageError);
});
