import type { NextFunction, Request, Response } from 'express';
import type { AppEnv } from '../config/env';
import { ForbiddenError } from '../errors/AppError';

function normalizeOrigin(raw: string): string | null {
  try {
    return new URL(raw).origin;
  } catch {
    return null;
  }
}

/**
 * Validates Origin / Referer / Sec-Fetch-Site headers for cookie-authenticated endpoints
 * (/auth/refresh and /auth/logout). Supports both explicit CORS_ORIGIN allowlists and
 * planned same-origin Nginx reverse-proxy deployments via X-Forwarded-Proto + Host.
 */
export function requireTrustedOrigin(env: AppEnv) {
  const allowedOrigins = new Set(
    env.CORS_ORIGIN.split(',')
      .map((s) => normalizeOrigin(s.trim()))
      .filter((o): o is string => Boolean(o)),
  );

  return (req: Request, _res: Response, next: NextFunction): void => {
    const secFetchSite = req.header('sec-fetch-site')?.toLowerCase();
    const originHeader = req.header('origin');
    const refererHeader = req.header('referer');

    const host = req.get('host');
    const proto = req.protocol || (env.COOKIE_SECURE ? 'https' : 'http');
    const sameOrigin = host ? `${proto}://${host}` : null;

    if (secFetchSite === 'cross-site') {
      next(new ForbiddenError('Cross-site request blocked by CSRF policy'));
      return;
    }

    if (originHeader) {
      const origin = normalizeOrigin(originHeader);
      if (!origin || (!allowedOrigins.has(origin) && origin !== sameOrigin)) {
        next(new ForbiddenError('Untrusted request Origin for cookie-authenticated endpoint'));
        return;
      }
      next();
      return;
    }

    if (refererHeader) {
      const refererOrigin = normalizeOrigin(refererHeader);
      if (!refererOrigin || (!allowedOrigins.has(refererOrigin) && refererOrigin !== sameOrigin)) {
        next(new ForbiddenError('Untrusted request Referer for cookie-authenticated endpoint'));
        return;
      }
      next();
      return;
    }

    // In production, if a browser session cookie is attached without Origin or Referer,
    // allow only explicit same-origin Fetch metadata or SPA request marker.
    if (env.NODE_ENV === 'production') {
      const hasSpaHeader = req.header('x-requested-with') === 'DataStraw-SPA';
      const isSameOriginFetch = secFetchSite === 'same-origin';
      if (!hasSpaHeader && !isSameOriginFetch) {
        next(new ForbiddenError('Missing Origin or Referer for cookie-authenticated endpoint'));
        return;
      }
    }

    next();
  };
}
