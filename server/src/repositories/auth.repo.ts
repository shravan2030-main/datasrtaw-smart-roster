import type { Queryable } from '../db/types';
import type { AppUser, UserRole } from '../types/auth';
import { toIsoTimestamp, toNullableIsoTimestamp, type DbRow } from './mappers';

export interface UserWithPassword extends AppUser {
  passwordHash: string;
}

export interface AuthSessionRow {
  id: string;
  userId: string;
  refreshTokenHash: string;
  expiresAt: string;
  revokedAt: string | null;
}

function mapUser(r: DbRow): UserWithPassword {
  return {
    id: String(r.id),
    employeeId: (r.employee_id as string | null) ?? null,
    email: String(r.email),
    fullName: String(r.full_name),
    passwordHash: String(r.password_hash),
    role: r.role as UserRole,
    podId: (r.pod_id as string | null) ?? null,
    isActive: Boolean(r.is_active),
    lastLoginAt: toNullableIsoTimestamp(r.last_login_at),
    createdAt: toIsoTimestamp(r.created_at),
    updatedAt: toIsoTimestamp(r.updated_at),
  };
}

export const authRepo = {
  async findUserByEmail(db: Queryable, email: string): Promise<UserWithPassword | null> {
    const res = await db.query<DbRow>('SELECT * FROM users WHERE LOWER(email) = LOWER($1)', [email]);
    return res.rows[0] ? mapUser(res.rows[0]) : null;
  },

  async findUserById(db: Queryable, id: string): Promise<AppUser | null> {
    const res = await db.query<DbRow>('SELECT * FROM users WHERE id = $1', [id]);
    if (!res.rows[0]) return null;
    const { passwordHash: _ph, ...user } = mapUser(res.rows[0]);
    return user;
  },

  async createUserIfAbsent(
    db: Queryable,
    user: {
      id: string;
      employeeId: string | null;
      email: string;
      fullName: string;
      passwordHash: string;
      role: UserRole;
      podId: string | null;
      isActive?: boolean;
    },
  ): Promise<boolean> {
    const res = await db.query<{ id: string }>(
      `INSERT INTO users (id, employee_id, email, full_name, password_hash, role, pod_id, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [
        user.id,
        user.employeeId,
        user.email,
        user.fullName,
        user.passwordHash,
        user.role,
        user.podId,
        user.isActive ?? true,
      ],
    );
    return (res.rowCount ?? res.rows.length) > 0;
  },

  async updatePasswordHash(
    db: Queryable,
    userId: string,
    passwordHash: string,
  ): Promise<AppUser | null> {
    const res = await db.query<DbRow>(
      'UPDATE users SET password_hash = $2 WHERE id = $1 RETURNING *',
      [userId, passwordHash],
    );
    if (!res.rows[0]) return null;
    const { passwordHash: _ph, ...user } = mapUser(res.rows[0]);
    return user;
  },

  async touchLastLogin(db: Queryable, userId: string): Promise<void> {
    await db.query('UPDATE users SET last_login_at = NOW() WHERE id = $1', [userId]);
  },

  async createSession(
    db: Queryable,
    session: {
      id: string;
      userId: string;
      refreshTokenHash: string;
      expiresAt: Date;
      ipAddress?: string;
      userAgent?: string;
    },
  ): Promise<void> {
    await db.query(
      `INSERT INTO auth_sessions (id, user_id, refresh_token_hash, expires_at, ip_address, user_agent)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        session.id,
        session.userId,
        session.refreshTokenHash,
        session.expiresAt.toISOString(),
        session.ipAddress ?? null,
        session.userAgent ?? null,
      ],
    );
  },

  async findSessionByTokenHash(db: Queryable, tokenHash: string): Promise<AuthSessionRow | null> {
    const res = await db.query<DbRow>(
      'SELECT * FROM auth_sessions WHERE refresh_token_hash = $1',
      [tokenHash],
    );
    if (!res.rows[0]) return null;
    const r = res.rows[0];
    return {
      id: String(r.id),
      userId: String(r.user_id),
      refreshTokenHash: String(r.refresh_token_hash),
      expiresAt: toIsoTimestamp(r.expires_at),
      revokedAt: toNullableIsoTimestamp(r.revoked_at),
    };
  },

  async findSessionByTokenHashForUpdate(
    db: Queryable,
    tokenHash: string,
  ): Promise<AuthSessionRow | null> {
    const res = await db.query<DbRow>(
      'SELECT * FROM auth_sessions WHERE refresh_token_hash = $1 FOR UPDATE',
      [tokenHash],
    );
    if (!res.rows[0]) return null;
    const r = res.rows[0];
    return {
      id: String(r.id),
      userId: String(r.user_id),
      refreshTokenHash: String(r.refresh_token_hash),
      expiresAt: toIsoTimestamp(r.expires_at),
      revokedAt: toNullableIsoTimestamp(r.revoked_at),
    };
  },

  async revokeSession(db: Queryable, sessionId: string): Promise<void> {
    await db.query('UPDATE auth_sessions SET revoked_at = NOW() WHERE id = $1', [sessionId]);
  },

  async revokeAllUserSessions(db: Queryable, userId: string): Promise<void> {
    await db.query('UPDATE auth_sessions SET revoked_at = NOW() WHERE user_id = $1 AND revoked_at IS NULL', [
      userId,
    ]);
  },
};
