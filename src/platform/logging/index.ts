/**
 * Structured logging (NFR-4): JSON lines through pino. Request logs carry the
 * request ID (`reqId`) and, once authenticated, the tenant (`tenantId`).
 */
import { pino, type DestinationStream, type Logger, type LoggerOptions } from 'pino';

export type { Logger } from 'pino';

export const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export function isLogLevel(value: string): value is LogLevel {
  return (LOG_LEVELS as readonly string[]).includes(value);
}

export function loggerOptions(level: LogLevel): LoggerOptions {
  return {
    level,
    base: { service: 'inverter-monitoring' },
    timestamp: pino.stdTimeFunctions.isoTime,
    messageKey: 'message',
    redact: { paths: ['req.headers.authorization', 'headers.authorization'], censor: '[redacted]' },
    formatters: {
      level: (label) => ({ level: label }),
    },
  };
}

/** A JSON logger writing to stdout, or to the given stream (tests). */
export function createLogger(level: LogLevel = 'info', destination?: DestinationStream): Logger {
  return destination === undefined
    ? pino(loggerOptions(level))
    : pino(loggerOptions(level), destination);
}
