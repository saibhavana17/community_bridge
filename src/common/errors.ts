export type ErrorCode =
  | 'INVALID_INPUT'
  | 'IDENTITY_REQUIRED'
  | 'UNKNOWN_IDENTITY'
  | 'INACTIVE_IDENTITY'
  | 'PERMISSION_DENIED'
  | 'NOT_FOUND'
  | 'INSUFFICIENT_FUNDS'
  | 'INVALID_STATE_TRANSITION'
  | 'DUPLICATE_OPERATION'
  | 'CONCURRENCY_CONFLICT'
  | 'DATABASE_ERROR'
  | 'INTERNAL_ERROR';

export interface PublicErrorPayload {
  ok: false;
  error: {
    code: ErrorCode;
    message: string;
    correlationId: string;
  };
}

/**
 * Typed domain error carrying a stable, client-safe error code and message.
 * Internal causes remain on the instance for server-side stderr logging only.
 */
export class AppError extends Error {
  public readonly code: ErrorCode;
  public readonly publicMessage: string;
  public readonly cause?: unknown;

  constructor(code: ErrorCode, publicMessage: string, cause?: unknown) {
    super(publicMessage);
    this.name = 'AppError';
    this.code = code;
    this.publicMessage = publicMessage;
    this.cause = cause;
  }
}

export function isSqliteBusyError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) {
    return false;
  }
  const code = (err as { code?: unknown }).code;
  return code === 'SQLITE_BUSY' || code === 'SQLITE_LOCKED';
}

export function toAppError(err: unknown): AppError {
  if (err instanceof AppError) {
    return err;
  }
  if (isSqliteBusyError(err)) {
    return new AppError(
      'CONCURRENCY_CONFLICT',
      'The operation could not acquire the database lock after multiple attempts. Please retry.',
      err,
    );
  }
  if (
    typeof err === 'object' &&
    err !== null &&
    typeof (err as { code?: unknown }).code === 'string' &&
    (err as { code: string }).code.startsWith('SQLITE_')
  ) {
    return new AppError('DATABASE_ERROR', 'A database error occurred while processing the request.', err);
  }
  return new AppError('INTERNAL_ERROR', 'An unexpected internal error occurred.', err);
}

export function toPublicErrorPayload(err: AppError, correlationId: string): PublicErrorPayload {
  return {
    ok: false,
    error: {
      code: err.code,
      message: err.publicMessage,
      correlationId,
    },
  };
}
