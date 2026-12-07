import { describe, expect, it } from 'vitest';
import { clientErrorAnswer, clientErrorResponse } from './client-error.js';

const UNPARSABLE = { code: 'INVALID_REQUEST', message: 'The request could not be parsed.' };
const TIMEOUT = { code: 'INVALID_REQUEST', message: 'The request was not received in time.' };

describe('clientErrorResponse (X-2: a request the HTTP parser refused)', () => {
  it.each([
    'HPE_HEADER_OVERFLOW',
    'HPE_INVALID_METHOD',
    'HPE_INVALID_TRANSFER_ENCODING',
    'HPE_INVALID_HEADER_TOKEN',
    'HPE_INVALID_URL',
    'HPE_UNEXPECTED_CONTENT_LENGTH',
    'SOMETHING_NEW',
  ])('maps %s to 400 INVALID_REQUEST, as 413 and 415 are', (code) => {
    expect(clientErrorResponse(code)).toEqual({ status: 400, body: UNPARSABLE });
  });

  it('maps an error without a code to 400 INVALID_REQUEST', () => {
    expect(clientErrorResponse(undefined)).toEqual({ status: 400, body: UNPARSABLE });
  });

  it('maps a request that did not arrive in time to 400 INVALID_REQUEST with its own message', () => {
    expect(clientErrorResponse('ERR_HTTP_REQUEST_TIMEOUT')).toEqual({ status: 400, body: TIMEOUT });
  });

  it('has no answer for a connection the client reset', () => {
    expect(clientErrorResponse('ECONNRESET')).toBeUndefined();
  });
});

describe('clientErrorAnswer (the raw HTTP/1.1 response written to the socket)', () => {
  const ID = '0b9c7f6e-1d2a-4c3b-8e5f-6a7b8c9d0e1f';

  it('is a complete 400 response in the one error shape, with the request ID, that closes the connection', () => {
    const body = JSON.stringify(UNPARSABLE);
    expect(clientErrorAnswer('HPE_INVALID_METHOD', ID)).toBe(
      'HTTP/1.1 400 Bad Request\r\n' +
        'Content-Type: application/json; charset=utf-8\r\n' +
        `Content-Length: ${body.length}\r\n` +
        `X-Request-Id: ${ID}\r\n` +
        'Connection: close\r\n' +
        '\r\n' +
        body,
    );
  });

  it('carries the timeout message for a timeout', () => {
    expect(clientErrorAnswer('ERR_HTTP_REQUEST_TIMEOUT', ID)?.endsWith(`\r\n\r\n${JSON.stringify(TIMEOUT)}`)).toBe(
      true,
    );
  });

  it('is nothing for a connection the client reset', () => {
    expect(clientErrorAnswer('ECONNRESET', ID)).toBeUndefined();
  });
});
