import type { NextFunction, Request, Response } from 'express';
import { z, type ZodType } from 'zod';
import { BadRequestError } from '../errors/AppError';

export function validateBody<T extends ZodType>(schema: T) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      next(new BadRequestError('Request body validation failed', z.flattenError(parsed.error)));
      return;
    }
    req.body = parsed.data;
    next();
  };
}

export function validateQuery<T extends ZodType>(schema: T) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const parsed = schema.safeParse(req.query);
    if (!parsed.success) {
      next(new BadRequestError('Query parameter validation failed', z.flattenError(parsed.error)));
      return;
    }
    req.query = parsed.data as Request['query'];
    next();
  };
}
