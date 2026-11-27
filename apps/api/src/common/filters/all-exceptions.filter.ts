import { ArgumentsHost, Catch, ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { ErrorCode } from '@nextwave/shared';
import { Prisma } from '@prisma/client';
import type { Response } from 'express';
import { ZodError } from 'zod';
import { AppError } from '../errors/app-error';

/** Maps every thrown error to the API error format; never leaks stack traces or SQL. */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  catch(exception: unknown, host: ArgumentsHost) {
    if (host.getType() !== 'http') return; // socket errors are handled by the gateway wrapper
    const res = host.switchToHttp().getResponse<Response>();
    const { status, body, retryAfter } = toErrorResponse(exception);
    if (status >= 500) this.logger.error(exception instanceof Error ? exception.stack : String(exception));
    if (retryAfter) res.setHeader('Retry-After', String(retryAfter));
    res.status(status).json(body);
  }
}

export function toErrorResponse(exception: unknown): {
  status: number;
  body: { error: { code: string; message: string; details?: unknown } };
  retryAfter?: number;
} {
  if (exception instanceof AppError) {
    const retryAfter = (exception.details as { retryAfterS?: number } | undefined)?.retryAfterS;
    return {
      status: exception.status,
      body: { error: { code: exception.code, message: exception.message, details: exception.details } },
      retryAfter,
    };
  }
  if (exception instanceof ZodError) {
    return {
      status: HttpStatus.BAD_REQUEST,
      body: {
        error: {
          code: ErrorCode.VALIDATION,
          message: exception.issues[0]?.message ?? 'Invalid input.',
          details: exception.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
        },
      },
    };
  }
  if (exception instanceof Prisma.PrismaClientKnownRequestError) {
    if (exception.code === 'P2002')
      return { status: 409, body: { error: { code: ErrorCode.CONFLICT, message: 'This already exists.' } } };
    if (exception.code === 'P2025')
      return { status: 404, body: { error: { code: ErrorCode.NOT_FOUND, message: 'Not found.' } } };
  }
  if (exception instanceof HttpException) {
    const status = exception.getStatus();
    const code =
      status === 404 ? ErrorCode.NOT_FOUND : status === 401 ? ErrorCode.UNAUTHENTICATED : status === 403 ? ErrorCode.FORBIDDEN : status === 429 ? ErrorCode.RATE_LIMITED : 'HTTP_ERROR';
    return { status, body: { error: { code, message: exception.message } } };
  }
  return {
    status: HttpStatus.INTERNAL_SERVER_ERROR,
    body: { error: { code: ErrorCode.INTERNAL, message: 'Something went wrong. Please try again.' } },
  };
}
