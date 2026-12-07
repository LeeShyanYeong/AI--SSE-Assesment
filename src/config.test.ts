import { describe, expect, it } from 'vitest';
import { ConfigError, isTestProfile, loadConfig } from './config.js';

const required = {
  DATABASE_URL: 'postgres://postgres:postgres@localhost:54329/inverter_monitoring',
  TENANT_A_TOKEN: 'tenant-a-token',
  TENANT_B_TOKEN: 'tenant-b-token',
  GATEWAY_TOKEN: 'telemetry-gateway-token',
};

describe('loadConfig', () => {
  it('reads the required values and defaults the rest (blueprint §9.3)', () => {
    expect(loadConfig(required)).toEqual({
      profile: 'default',
      host: '0.0.0.0',
      port: 8080,
      databaseUrl: required.DATABASE_URL,
      tokens: {
        tenantAToken: 'tenant-a-token',
        tenantBToken: 'tenant-b-token',
        gatewayToken: 'telemetry-gateway-token',
      },
      freshnessWindow: 300_000_000n,
      maxFutureSkew: 30_000_000n,
      logLevel: 'info',
    });
  });

  it('lets the environment win over every default', () => {
    const config = loadConfig({
      ...required,
      APP_PROFILE: 'test',
      HOST: 'localhost',
      PORT: '9090',
      FRESHNESS_WINDOW: 'PT10M',
      MAX_FUTURE_SKEW: 'PT1M',
      LOG_LEVEL: 'warn',
    });
    expect(config).toMatchObject({
      profile: 'test',
      host: 'localhost',
      port: 9090,
      freshnessWindow: 600_000_000n,
      maxFutureSkew: 60_000_000n,
      logLevel: 'warn',
    });
  });

  it('treats an empty value as unset', () => {
    expect(loadConfig({ ...required, PORT: '' }).port).toBe(8080);
  });

  it('lists every missing required value', () => {
    expect(() => loadConfig({})).toThrow(ConfigError);
    try {
      loadConfig({});
    } catch (error) {
      expect((error as ConfigError).problems).toEqual([
        'DATABASE_URL is required.',
        'TENANT_A_TOKEN is required.',
        'TENANT_B_TOKEN is required.',
        'GATEWAY_TOKEN is required.',
      ]);
      expect((error as ConfigError).message).toContain('- DATABASE_URL is required.');
    }
  });

  it.each(['0', '65536', 'abc', '80.5', '-1'])('refuses PORT=%s', (port) => {
    expect(() => loadConfig({ ...required, PORT: port })).toThrow(
      'PORT must be a port number from 1 to 65535.',
    );
  });

  it.each(['1', '65535'])('accepts PORT=%s', (port) => {
    expect(loadConfig({ ...required, PORT: port }).port).toBe(Number(port));
  });

  it('refuses a malformed duration', () => {
    expect(() => loadConfig({ ...required, FRESHNESS_WINDOW: '5 minutes' })).toThrow(
      'FRESHNESS_WINDOW must be an ISO-8601 duration such as PT5M.',
    );
  });

  it('refuses an unknown log level', () => {
    expect(() => loadConfig({ ...required, LOG_LEVEL: 'loud' })).toThrow('LOG_LEVEL must be one of');
  });
});

describe('isTestProfile', () => {
  it('is true only for the test profile', () => {
    expect(isTestProfile({ profile: 'test' })).toBe(true);
    expect(isTestProfile({ profile: 'TEST' })).toBe(false);
    expect(isTestProfile({ profile: 'default' })).toBe(false);
  });
});
