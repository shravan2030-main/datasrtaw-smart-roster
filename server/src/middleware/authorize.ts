import type { NextFunction, Request, Response } from 'express';
import { ForbiddenError, UnauthorizedError } from '../errors/AppError';
import type { AuthenticatedUser, UserRole } from '../types/auth';

export function requireRoles(...allowedRoles: UserRole[]) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(new UnauthorizedError());
      return;
    }
    if (!allowedRoles.includes(req.user.role)) {
      next(new ForbiddenError(`Role '${req.user.role}' is not permitted for this action`));
      return;
    }
    next();
  };
}

export function assertPodAccess(user: AuthenticatedUser, targetPodId: string | null): void {
  if (user.role === 'ops_manager') return;
  if (user.role === 'pod_lead') {
    if (!user.podId || targetPodId !== user.podId) {
      throw new ForbiddenError('Pod Leads can only modify resources belonging to their own pod');
    }
    return;
  }
  throw new ForbiddenError('Viewer role does not have write access');
}

export function assertPodReadAccess(user: AuthenticatedUser, targetPodId: string | null): void {
  if (user.role === 'ops_manager') return;
  if (user.role === 'pod_lead' || user.role === 'viewer') {
    if (!user.podId || targetPodId !== user.podId) {
      throw new ForbiddenError('Access denied for resources outside your assigned pod');
    }
    return;
  }
  throw new ForbiddenError('Insufficient permissions to read this resource');
}

export function assertScopeReadAccess(
  user: AuthenticatedUser,
  scope: 'company' | 'pod',
  podId: string | null,
): void {
  if (user.role === 'ops_manager') return;
  if (!user.podId || scope !== 'pod' || podId !== user.podId) {
    throw new ForbiddenError('Access denied for company-wide or cross-pod rosters');
  }
}

export function assertScopeWriteAccess(
  user: AuthenticatedUser,
  scope: 'company' | 'pod',
  podId: string | null,
): void {
  if (user.role === 'ops_manager') return;
  if (user.role === 'pod_lead') {
    if (!user.podId || scope !== 'pod' || podId !== user.podId) {
      throw new ForbiddenError('Pod Leads can only modify pod-scoped rosters belonging to their own pod');
    }
    return;
  }
  throw new ForbiddenError('Viewer role does not have write access');
}
