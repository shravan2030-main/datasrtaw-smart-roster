import type { NextFunction, Request, Response } from 'express';
import type { Logger } from 'pino';
import { z, ZodError } from 'zod';
import { AppError } from '../errors/AppError';

interface PgErrorLike {
  code?: string;
  detail?: string;
  constraint?: string;
}

export function createErrorHandler(logger: Logger, isProd: boolean) {
  return (err: unknown, req: Request, res: Response, _next: NextFunction): void => {
    const requestId = req.requestId ?? 'unknown';

    if (err instanceof AppError) {
      res.status(err.statusCode).json({
        error: {
          code: err.code,
          message: err.message,
          details: isProd ? undefined : err.details,
          requestId,
        },
      });
      return;
    }

    if (err instanceof ZodError) {
      res.status(400).json({
        error: {
          code: 'BAD_REQUEST',
          message: 'Validation failed',
          details: isProd ? undefined : z.flattenError(err),
          requestId,
        },
      });
      return;
    }

    const pgErr = err as PgErrorLike;
    if (pgErr?.code === '23505') {
      res.status(409).json({
        error: {
          code: 'CONFLICT',
          message: 'Duplicate key violates unique constraint',
          details: isProd ? undefined : pgErr.detail,
          requestId,
        },
      });
      return;
    }
    if (pgErr?.code === '23503' || pgErr?.code === '23514') {
      res.status(400).json({
        error: {
          code: 'BAD_REQUEST',
          message: 'Database referential or check constraint violated',
          details: isProd ? undefined : pgErr.detail,
          requestId,
        },
      });
      return;
    }
    if (pgErr?.code === '40001' || pgErr?.code === '40P01') {
      res.status(409).json({
        error: {
          code: 'CONFLICT',
          message: 'Concurrent transaction conflict, please retry',
          requestId,
        },
      });
      return;
    }

    logger.error(
      isProd
        ? {
            errName: (err as Error)?.name ?? 'Error',
            pgCode: pgErr?.code,
            requestId,
            path: req.path,
          }
        : { err, requestId, path: req.originalUrl },
      'Unhandled server error',
    );
    res.status(500).json({
      error: {
        code: 'INTERNAL_SERVER_ERROR',
        message: isProd ? 'An unexpected internal error occurred' : (err as Error)?.message ?? 'Unknown error',
        requestId,
      },
    });
  };
}
