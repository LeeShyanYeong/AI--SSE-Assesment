/**
 * Configuration from environment variables (blueprint §9.3). Secrets and the
 * database have no default: Compose sets them, and so does the local-mode
 * start script. The spec's thresholds default to the values of §9.3.
 */
import type { TokenConfig } from './api/auth/index.js';
import { isLogLevel, type LogLevel } from './platform/logging/index.js';
import { parseDuration, type Duration } from './platform/time/index.js';

export const TEST_PROFILE = 'test';

export interface AppConfig {
  /** `test` enables /_test/* and the settable clock; any other value does not. */
  readonly profile: string;
  readonly host: string;
  readonly port: number;
  readonly databaseUrl: string;
  readonly tokens: TokenConfig;
  readonly freshnessWindow: Duration;
  readonly maxFutureSkew: Duration;
  readonly logLevel: LogLevel;
}

export class ConfigError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`Invalid configuration:\n- ${problems.join('\n- ')}`);
    this.name = 'ConfigError';
  }
}

type Env = Readonly<Record<string, string | undefined>>;

export function isTestProfile(config: Pick<AppConfig, 'profile'>): boolean {
  return config.profile === TEST_PROFILE;
}

export function loadConfig(env: Env): AppConfig {
  const problems: string[] = [];
  const value = (name: string, fallback?: string): string => {
    const raw = env[name];
    if (raw !== undefined && raw !== '') {
      return raw;
    }
    if (fallback === undefined) {
      problems.push(`${name} is required.`);
      return '';
    }
    return fallback;
  };
  const duration = (name: string, fallback: string): Duration => {
    const parsed = parseDuration(value(name, fallback));
    if (parsed === undefined) {
      problems.push(`${name} must be an ISO-8601 duration such as ${fallback}.`);
      return 0n;
    }
    return parsed;
  };

  const portText = value('PORT', '8080');
  const port = Number(portText);
  if (!/^\d+$/.test(portText) || port < 1 || port > 65_535) {
    problems.push('PORT must be a port number from 1 to 65535.');
  }
  const logLevel = value('LOG_LEVEL', 'info');
  if (!isLogLevel(logLevel)) {
    problems.push('LOG_LEVEL must be one of fatal, error, warn, info, debug, trace, silent.');
  }

  const config: AppConfig = {
    profile: value('APP_PROFILE', 'default'),
    host: value('HOST', '0.0.0.0'),
    port,
    databaseUrl: value('DATABASE_URL'),
    tokens: {
      tenantAToken: value('TENANT_A_TOKEN'),
      tenantBToken: value('TENANT_B_TOKEN'),
      gatewayToken: value('GATEWAY_TOKEN'),
    },
    freshnessWindow: duration('FRESHNESS_WINDOW', 'PT5M'),
    maxFutureSkew: duration('MAX_FUTURE_SKEW', 'PT30S'),
    logLevel: logLevel as LogLevel,
  };
  if (problems.length > 0) {
    throw new ConfigError(problems);
  }
  return config;
}
