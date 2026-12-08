import { describe, expect, it } from 'vitest';
import {
  AppError,
  DEFAULT_MESSAGE,
  ERROR_STATUS,
  errorResponse,
  statusOf,
  toErrorResponse,
  type ErrorCode,
} from './index.js';

describe('error table (blueprint §8.3)', () => {
  it.each([
    ['INVALID_REQUEST', 400],
    ['UNAUTHENTICATED', 401],
    ['FORBIDDEN', 403],
    ['NOT_FOUND', 404],
    ['ASSET_ID_TAKEN', 409],
    ['SOURCE_IN_USE', 409],
    ['REPLACEMENT_CONFLICT', 409],
    ['UNKNOWN_SOURCE', 422],
    ['OUTSIDE_ASSIGNMENT_WINDOW', 422],
    ['FUTURE_MEASUREMENT', 422],
    ['INTERNAL', 500],
    ['UNAVAILABLE', 503],
  ] as const)('%s is %i', (code, status) => {
    expect(statusOf(code)).toBe(status);
  });

  it('has exactly the twelve codes of the table', () => {
    expect(Object.keys(ERROR_STATUS)).toHaveLength(12);
  });

  it('has a non-empty default message for every code', () => {
    for (const code of Object.keys(ERROR_STATUS) as ErrorCode[]) {
      expect(DEFAULT_MESSAGE[code].length).toBeGreaterThan(0);
    }
    expect(Object.keys(DEFAULT_MESSAGE).sort()).toEqual(Object.keys(ERROR_STATUS).sort());
  });

  it('has these default messages', () => {
    expect(DEFAULT_MESSAGE).toEqual({
      INVALID_REQUEST: 'The request is invalid.',
      UNAUTHENTICATED: 'A valid bearer token is required.',
      FORBIDDEN: 'This identity may not call this endpoint.',
      NOT_FOUND: 'Not found.',
      ASSET_ID_TAKEN: 'The asset ID already exists in this tenant.',
      SOURCE_IN_USE: 'The telemetry source ID is assigned to an inverter.',
      REPLACEMENT_CONFLICT: 'The replacement conflicts with the active assignment.',
      UNKNOWN_SOURCE: 'The telemetry source ID has never been assigned.',
      OUTSIDE_ASSIGNMENT_WINDOW: "The reading was measured outside its source's assignment period.",
      FUTURE_MEASUREMENT:
        'The reading was measured more than the allowed skew after server time.',
      INTERNAL: 'Internal error.',
      UNAVAILABLE: 'The service is not ready.',
    });
  });
});

describe('AppError', () => {
  it('carries a code and the default message of that code', () => {
    const error = new AppError('NOT_FOUND');
    expect(error).toBeInstanceOf(Error);
    expect(error.code).toBe('NOT_FOUND');
    expect(error.message).toBe('Not found.');
    expect(error.name).toBe('AppError');
  });

  it('carries a given message', () => {
    expect(new AppError('INVALID_REQUEST', 'assetId is required.').message).toBe(
      'assetId is required.',
    );
  });
});

describe('errorResponse', () => {
  it('builds the one error shape with the status of the code', () => {
    expect(errorResponse('SOURCE_IN_USE')).toEqual({
      status: 409,
      body: { code: 'SOURCE_IN_USE', message: 'The telemetry source ID is assigned to an inverter.' },
    });
  });

  it('uses a given message', () => {
    expect(errorResponse('INVALID_REQUEST', 'bad')).toEqual({
      status: 400,
      body: { code: 'INVALID_REQUEST', message: 'bad' },
    });
  });
});

describe('toErrorResponse', () => {
  it('keeps the code and message of an AppError', () => {
    expect(toErrorResponse(new AppError('FORBIDDEN', 'no'))).toEqual({
      status: 403,
      body: { code: 'FORBIDDEN', message: 'no' },
    });
  });

  it('keeps the code of an AppError even if it also has a status code', () => {
    const error = Object.assign(new AppError('UNAVAILABLE'), { statusCode: 400 });
    expect(toErrorResponse(error).body.code).toBe('UNAVAILABLE');
  });

  it('maps a framework 404 to NOT_FOUND with the default message', () => {
    const error = Object.assign(new Error('Route GET:/x not found'), { statusCode: 404 });
    expect(toErrorResponse(error)).toEqual({
      status: 404,
      body: { code: 'NOT_FOUND', message: 'Not found.' },
    });
  });

  it.each([400, 413, 415, 499])('maps a framework %i to INVALID_REQUEST with its message', (statusCode) => {
    const error = Object.assign(new Error('Body is not valid JSON'), { statusCode });
    expect(toErrorResponse(error)).toEqual({
      status: 400,
      body: { code: 'INVALID_REQUEST', message: 'Body is not valid JSON' },
    });
  });

  it('uses the default message for a framework 4xx without one', () => {
    const error = Object.assign(new Error(''), { statusCode: 400 });
    expect(toErrorResponse(error).body.message).toBe('The request is invalid.');
  });

  it('uses the default message for a non-Error object with a 4xx status', () => {
    expect(toErrorResponse({ statusCode: 400, message: 'raw' })).toEqual({
      status: 400,
      body: { code: 'INVALID_REQUEST', message: 'The request is invalid.' },
    });
  });

  it.each([399, 500, 503])('maps a framework %i to INTERNAL and hides its message', (statusCode) => {
    const error = Object.assign(new Error('secret detail'), { statusCode });
    expect(toErrorResponse(error)).toEqual({
      status: 500,
      body: { code: 'INTERNAL', message: 'Internal error.' },
    });
  });

  it('maps an error with a non-numeric status code to INTERNAL', () => {
    const error = Object.assign(new Error('x'), { statusCode: '400' });
    expect(toErrorResponse(error).status).toBe(500);
  });

  it.each([[new Error('boom')], ['text'], [null], [undefined], [42]])(
    'maps anything else to INTERNAL: %j',
    (thrown) => {
      expect(toErrorResponse(thrown)).toEqual({
        status: 500,
        body: { code: 'INTERNAL', message: 'Internal error.' },
      });
    },
  );
});
