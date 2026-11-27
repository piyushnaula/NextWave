import { HttpStatus } from '@nestjs/common';
import { ErrorCode } from '@nextwave/shared';

/**
 * The one error type services throw. The global filter turns it into
 * `{ error: { code, message, details } }` with the given HTTP status.
 */
export class AppError extends Error {
  constructor(
    public readonly status: HttpStatus,
    public readonly code: ErrorCode | string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }

  static badRequest(code: ErrorCode | string, message: string, details?: unknown) {
    return new AppError(HttpStatus.BAD_REQUEST, code, message, details);
  }
  static unauthorized(message = 'Please sign in again.', code: ErrorCode | string = ErrorCode.UNAUTHENTICATED) {
    return new AppError(HttpStatus.UNAUTHORIZED, code, message);
  }
  static forbidden(message = 'You do not have access to this.', code: ErrorCode | string = ErrorCode.FORBIDDEN, details?: unknown) {
    return new AppError(HttpStatus.FORBIDDEN, code, message, details);
  }
  /** Also used for "exists but not visible to you" so we never leak existence. */
  static notFound(message = 'Not found.') {
    return new AppError(HttpStatus.NOT_FOUND, ErrorCode.NOT_FOUND, message);
  }
  static conflict(code: ErrorCode | string, message: string, details?: unknown) {
    return new AppError(HttpStatus.CONFLICT, code, message, details);
  }
  static unprocessable(code: ErrorCode | string, message: string, details?: unknown) {
    return new AppError(HttpStatus.UNPROCESSABLE_ENTITY, code, message, details);
  }
  static tooMany(message: string, retryAfterS?: number, code: ErrorCode | string = ErrorCode.RATE_LIMITED) {
    return new AppError(HttpStatus.TOO_MANY_REQUESTS, code, message, retryAfterS ? { retryAfterS } : undefined);
  }
}
