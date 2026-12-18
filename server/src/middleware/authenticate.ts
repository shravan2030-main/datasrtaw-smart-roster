import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import type { AppEnv } from '../config/env';
import { UnauthorizedError } from '../errors/AppError';
import type { AuthenticatedUser } from '../types/auth';

export function createAuthenticateMiddleware(env: AppEnv) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      next(new UnauthorizedError('Missing or invalid Authorization header'));
      return;
    }
    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      next(new UnauthorizedError('Empty bearer token'));
      return;
    }
    try {
      const payload = jwt.verify(token, env.JWT_ACCESS_SECRET) as AuthenticatedUser & {
        sub?: string;
      };
      req.user = {
        userId: payload.userId ?? payload.sub ?? '',
        email: payload.email,
        fullName: payload.fullName,
        role: payload.role,
        podId: payload.podId ?? null,
        employeeId: payload.employeeId ?? null,
      };
      next();
    } catch {
      next(new UnauthorizedError('Invalid or expired access token'));
    }
  };
}
