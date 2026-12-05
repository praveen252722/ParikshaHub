import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { ZodError, type ZodTypeAny, type z } from 'zod';
import type { Logger } from '@parikshahub/logger';

export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function notFound(message = 'Resource not found'): AppError {
  return new AppError(404, 'NOT_FOUND', message);
}

export function conflict(message: string, details?: unknown): AppError {
  return new AppError(409, 'CONFLICT', message, details);
}

export function forbidden(message = 'Forbidden'): AppError {
  return new AppError(403, 'FORBIDDEN', message);
}

export function unauthorized(message = 'Unauthorized'): AppError {
  return new AppError(401, 'UNAUTHORIZED', message);
}

export function asyncHandler(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  return (req, res, next) => {
    void handler(req, res, next).catch(next);
  };
}

export function parse<T extends ZodTypeAny>(schema: T, value: unknown): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      result.error.issues
        .map((issue) => `${issue.path.join('.') || '(body)'}: ${issue.message}`)
        .join('; '),
      result.error.issues,
    );
  }
  return result.data;
}

export function errorHandler(logger: Logger): (
  error: unknown,
  req: Request,
  res: Response,
  next: NextFunction,
) => void {
  return (error, req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const correlationId = (req as Request & { correlationId?: string }).correlationId;
    if (error instanceof AppError) {
      if (error.status >= 500) {
        logger.error({ err: error, correlationId }, 'request failed');
      } else {
        logger.warn(
          { code: error.code, status: error.status, correlationId },
          error.message,
        );
      }
      res.status(error.status).json({
        error: {
          code: error.code,
          message: error.message,
          details: error.details,
          correlationId,
        },
      });
      return;
    }
    // Schemas that are parsed inside domain code (not through `parse`) can
    // still throw a raw ZodError. A malformed request is a client error, not a
    // 500, so map it the same way `parse` does.
    if (error instanceof ZodError) {
      logger.warn(
        { code: 'VALIDATION_ERROR', status: 400, correlationId },
        'request validation failed',
      );
      res.status(400).json({
        error: {
          code: 'VALIDATION_ERROR',
          message: error.issues
            .map((issue) => `${issue.path.join('.') || '(body)'}: ${issue.message}`)
            .join('; '),
          details: error.issues,
          correlationId,
        },
      });
      return;
    }
    logger.error({ err: error, correlationId }, 'unhandled request failure');
    res.status(500).json({
      error: { code: 'INTERNAL_ERROR', message: 'Internal server error', correlationId },
    });
  };
}

export function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'P2002'
  );
}
