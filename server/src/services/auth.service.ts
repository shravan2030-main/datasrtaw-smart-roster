import crypto from 'node:crypto';
import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import type { AppEnv } from '../config/env';
import type { DbPool } from '../db/types';
import { withTransaction } from '../db/transaction';
import { UnauthorizedError } from '../errors/AppError';
import { authRepo } from '../repositories/auth.repo';
import { rosterRepo } from '../repositories/roster.repo';
import type { AppUser, AuthenticatedUser } from '../types/auth';

function hashToken(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

function signAccessToken(user: AppUser, env: AppEnv): string {
  const payload: AuthenticatedUser = {
    userId: user.id,
    email: user.email,
    fullName: user.fullName,
    role: user.role,
    podId: user.podId,
    employeeId: user.employeeId,
  };
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    subject: user.id,
    expiresIn: env.JWT_ACCESS_TTL as jwt.SignOptions['expiresIn'],
  });
}

export function createAuthService(db: DbPool, env: AppEnv) {
  return {
    async login(params: {
      email: string;
      password: string;
      ipAddress?: string;
      userAgent?: string;
      requestId?: string;
    }): Promise<{ user: AppUser; accessToken: string; refreshToken: string }> {
      const userWithHash = await authRepo.findUserByEmail(db, params.email);
      if (!userWithHash || !userWithHash.isActive) {
        throw new UnauthorizedError('Invalid email or password');
      }
      const valid = await argon2.verify(userWithHash.passwordHash, params.password);
      if (!valid) {
        throw new UnauthorizedError('Invalid email or password');
      }

      const { passwordHash: _ph, ...user } = userWithHash;
      const rawRefresh = crypto.randomBytes(48).toString('hex');
      const refreshHash = hashToken(rawRefresh);
      const expiresAt = new Date(Date.now() + env.JWT_REFRESH_DAYS * 86_400_000);

      await withTransaction(db, async (client) => {
        await authRepo.touchLastLogin(client, user.id);
        await authRepo.createSession(client, {
          id: `sess-${crypto.randomUUID()}`,
          userId: user.id,
          refreshTokenHash: refreshHash,
          expiresAt,
          ipAddress: params.ipAddress,
          userAgent: params.userAgent,
        });
        await rosterRepo.appendAuditLog(client, {
          id: `aud-${crypto.randomUUID()}`,
          requestId: params.requestId,
          actorUserId: user.id,
          actorEmail: user.email,
          action: 'AUTH_LOGIN',
          entityType: 'user',
          entityId: user.id,
          podId: user.podId,
        });
      });

      const accessToken = signAccessToken(user, env);
      return { user, accessToken, refreshToken: rawRefresh };
    },

    async refresh(params: {
      refreshToken: string;
      ipAddress?: string;
      userAgent?: string;
      requestId?: string;
    }): Promise<{ user: AppUser; accessToken: string; refreshToken: string }> {
      if (!params.refreshToken) {
        throw new UnauthorizedError('Missing refresh token');
      }
      const tokenHash = hashToken(params.refreshToken);

      type RefreshOutcome =
        | { outcome: 'missing' }
        | { outcome: 'reuse_detected' }
        | { outcome: 'expired' }
        | { outcome: 'inactive_user' }
        | { outcome: 'ok'; user: AppUser; accessToken: string; refreshToken: string };

      const result = await withTransaction(db, async (client): Promise<RefreshOutcome> => {
        const session = await authRepo.findSessionByTokenHashForUpdate(client, tokenHash);
        if (!session) {
          return { outcome: 'missing' };
        }

        // Refresh-token reuse detection: revoking a previously rotated/revoked token invalidates
        // the user's entire active session family and commits before returning 401.
        if (session.revokedAt !== null) {
          await authRepo.revokeAllUserSessions(client, session.userId);
          const owner = await authRepo.findUserById(client, session.userId);
          await rosterRepo.appendAuditLog(client, {
            id: `aud-${crypto.randomUUID()}`,
            requestId: params.requestId,
            actorUserId: session.userId,
            actorEmail: owner?.email ?? 'unknown',
            action: 'AUTH_REFRESH_REUSE_DETECTED',
            entityType: 'auth_session',
            entityId: session.id,
            podId: owner?.podId ?? null,
            afterState: { ipAddress: params.ipAddress, userAgent: params.userAgent },
          });
          return { outcome: 'reuse_detected' };
        }

        if (new Date(session.expiresAt).getTime() <= Date.now()) {
          await authRepo.revokeSession(client, session.id);
          return { outcome: 'expired' };
        }

        const user = await authRepo.findUserById(client, session.userId);
        if (!user || !user.isActive) {
          await authRepo.revokeAllUserSessions(client, session.userId);
          return { outcome: 'inactive_user' };
        }

        // Rotate refresh token atomically inside transaction
        await authRepo.revokeSession(client, session.id);
        const nextRawRefresh = crypto.randomBytes(48).toString('hex');
        const nextHash = hashToken(nextRawRefresh);
        const nextSessionId = `sess-${crypto.randomUUID()}`;
        const expiresAt = new Date(Date.now() + env.JWT_REFRESH_DAYS * 86_400_000);

        await authRepo.createSession(client, {
          id: nextSessionId,
          userId: user.id,
          refreshTokenHash: nextHash,
          expiresAt,
          ipAddress: params.ipAddress,
          userAgent: params.userAgent,
        });
        await rosterRepo.appendAuditLog(client, {
          id: `aud-${crypto.randomUUID()}`,
          requestId: params.requestId,
          actorUserId: user.id,
          actorEmail: user.email,
          action: 'AUTH_REFRESH',
          entityType: 'auth_session',
          entityId: nextSessionId,
          podId: user.podId,
          afterState: { previousSessionId: session.id },
        });

        const accessToken = signAccessToken(user, env);
        return { outcome: 'ok', user, accessToken, refreshToken: nextRawRefresh };
      });

      if (result.outcome === 'reuse_detected') {
        throw new UnauthorizedError('Refresh token reuse detected; active sessions revoked');
      }
      if (result.outcome === 'missing' || result.outcome === 'expired') {
        throw new UnauthorizedError('Refresh session invalid or expired');
      }
      if (result.outcome === 'inactive_user') {
        throw new UnauthorizedError('User account inactive or missing');
      }
      return {
        user: result.user,
        accessToken: result.accessToken,
        refreshToken: result.refreshToken,
      };
    },

    async logout(
      refreshToken?: string,
      meta?: { ipAddress?: string; userAgent?: string; requestId?: string },
    ): Promise<void> {
      if (!refreshToken) return;
      const tokenHash = hashToken(refreshToken);
      await withTransaction(db, async (client) => {
        const session = await authRepo.findSessionByTokenHashForUpdate(client, tokenHash);
        if (session && !session.revokedAt) {
          await authRepo.revokeSession(client, session.id);
          const owner = await authRepo.findUserById(client, session.userId);
          await rosterRepo.appendAuditLog(client, {
            id: `aud-${crypto.randomUUID()}`,
            requestId: meta?.requestId,
            actorUserId: session.userId,
            actorEmail: owner?.email ?? 'unknown',
            action: 'AUTH_LOGOUT',
            entityType: 'auth_session',
            entityId: session.id,
            podId: owner?.podId ?? null,
            afterState: { ipAddress: meta?.ipAddress },
          });
        }
      });
    },

    async getMe(userId: string): Promise<AppUser> {
      const user = await authRepo.findUserById(db, userId);
      if (!user || !user.isActive) {
        throw new UnauthorizedError('User session no longer active');
      }
      return user;
    },
  };
}
