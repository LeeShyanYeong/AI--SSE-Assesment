/**
 * The one error shape `{ code, message }` and the error table of blueprint §8.3.
 */

/** HTTP status of every error code, exactly as blueprint §8.3 lists them. */
export const ERROR_STATUS = {
  INVALID_REQUEST: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  ASSET_ID_TAKEN: 409,
  SOURCE_IN_USE: 409,
  REPLACEMENT_CONFLICT: 409,
  UNKNOWN_SOURCE: 422,
  OUTSIDE_ASSIGNMENT_WINDOW: 422,
  FUTURE_MEASUREMENT: 422,
  INTERNAL: 500,
  UNAVAILABLE: 503,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

/** A default message per code, used when the caller gives none. */
export const DEFAULT_MESSAGE: Readonly<Record<ErrorCode, string>> = {
  INVALID_REQUEST: 'The request is invalid.',
  UNAUTHENTICATED: 'A valid bearer token is required.',
  FORBIDDEN: 'This identity may not call this endpoint.',
  NOT_FOUND: 'Not found.',
  ASSET_ID_TAKEN: 'The asset ID already exists in this tenant.',
  SOURCE_IN_USE: 'The telemetry source ID is assigned to an inverter.',
  REPLACEMENT_CONFLICT: 'The replacement conflicts with the active assignment.',
  UNKNOWN_SOURCE: 'The telemetry source ID has never been assigned.',
  OUTSIDE_ASSIGNMENT_WINDOW: "The reading was measured outside its source's assignment period.",
  FUTURE_MEASUREMENT: 'The reading was measured more than the allowed skew after server time.',
  INTERNAL: 'Internal error.',
  UNAVAILABLE: 'The service is not ready.',
};

export interface ErrorBody {
  readonly code: ErrorCode;
  readonly message: string;
}

export interface ErrorResponse {
  readonly status: number;
  readonly body: ErrorBody;
}

/** An expected failure with a code of the error table. */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string = DEFAULT_MESSAGE[code],
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export function statusOf(code: ErrorCode): number {
  return ERROR_STATUS[code];
}

export function errorResponse(code: ErrorCode, message: string = DEFAULT_MESSAGE[code]): ErrorResponse {
  return { status: statusOf(code), body: { code, message } };
}

/** The numeric `statusCode` a framework error carries, or NaN. */
function statusCodeOf(error: unknown): number {
  const statusCode = (error as { statusCode?: unknown } | null | undefined)?.statusCode;
  return typeof statusCode === 'number' ? statusCode : Number.NaN;
}

function messageOf(error: unknown): string | undefined {
  return error instanceof Error && error.message !== '' ? error.message : undefined;
}

/**
 * Maps anything thrown while serving a request to one status and error body.
 *
 * - An AppError keeps its code and message.
 * - A framework error with status 404 is NOT_FOUND.
 * - Any other framework error with a 4xx status (malformed JSON, wrong content
 *   type, body too large) is INVALID_REQUEST: the error table has no other
 *   client-error code for them.
 * - Everything else is INTERNAL, and its message is never shown.
 */
export function toErrorResponse(error: unknown): ErrorResponse {
  if (error instanceof AppError) {
    return errorResponse(error.code, error.message);
  }
  const statusCode = statusCodeOf(error);
  if (statusCode === 404) {
    return errorResponse('NOT_FOUND');
  }
  if (statusCode >= 400 && statusCode <= 499) {
    return errorResponse('INVALID_REQUEST', messageOf(error));
  }
  return errorResponse('INTERNAL');
}
