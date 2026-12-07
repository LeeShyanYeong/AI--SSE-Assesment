/**
 * The answer to a request Node's HTTP parser refused before the app saw it
 * (X-2): an oversized header, a garbage request line, Content-Length with
 * Transfer-Encoding, a control character in the target or a header, a
 * request that did not arrive in time. The error table (§8.3) has no code for
 * these, so they are 400 INVALID_REQUEST in the one error shape, as a body
 * that is too large (413) or of a type the app does not parse (415) already
 * is. The message never repeats the caller's bytes.
 */
import { errorResponse, type ErrorResponse } from './errors.js';

/** Node's code for a connection the client reset: nobody is left to answer. */
const CONNECTION_RESET = 'ECONNRESET';

/** Node's code for a request whose headers or body did not arrive in time. */
const REQUEST_TIMEOUT = 'ERR_HTTP_REQUEST_TIMEOUT';

export const UNPARSABLE_REQUEST_MESSAGE = 'The request could not be parsed.';
export const LATE_REQUEST_MESSAGE = 'The request was not received in time.';

/** Status and body for a request the parser refused with `parserCode`, or undefined when there is no one to answer. */
export function clientErrorResponse(parserCode: string | undefined): ErrorResponse | undefined {
  if (parserCode === CONNECTION_RESET) {
    return undefined;
  }
  return errorResponse(
    'INVALID_REQUEST',
    parserCode === REQUEST_TIMEOUT ? LATE_REQUEST_MESSAGE : UNPARSABLE_REQUEST_MESSAGE,
  );
}

/**
 * The bytes written to the socket of a request the parser refused: a whole
 * HTTP/1.1 400 response in the one error shape with the request ID, which
 * closes the connection (the parser cannot read another request on it). Or
 * undefined when there is no one to answer.
 */
export function clientErrorAnswer(parserCode: string | undefined, requestId: string): string | undefined {
  const response = clientErrorResponse(parserCode);
  if (response === undefined) {
    return undefined;
  }
  const body = JSON.stringify(response.body);
  return [
    `HTTP/1.1 ${response.status} Bad Request`,
    'Content-Type: application/json; charset=utf-8',
    `Content-Length: ${new TextEncoder().encode(body).length}`,
    `X-Request-Id: ${requestId}`,
    'Connection: close',
    '',
    body,
  ].join('\r\n');
}
