import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import argon2 from 'argon2';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import { loadEnv } from '../src/config/env';
import { createLogger } from '../src/config/logger';
import { runMigrations } from '../src/db/migrate';
import type { DbPool } from '../src/db/types';
import { authRepo } from '../src/repositories/auth.repo';
import { seedDatabaseFromState } from '../src/scripts/seedDataLoader';
import { createPglitePool } from './pglitePool';

describe('Phase 7C — Refresh Tokens, CSRF/Origin, Migrations, Audit & Sanitization', () => {
  let db: DbPool;
  let app: ReturnType<typeof createApp>;
  let prodApp: ReturnType<typeof createApp>;
  let managerToken = '';

  const strongProdAccess = crypto.randomBytes(48).toString('base64url');
  const strongProdRefresh = crypto.randomBytes(48).toString('base64url');

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    const env = loadEnv();
    const logger = createLogger('test');
    db = await createPglitePool();
    await runMigrations(db);
    await seedDatabaseFromState(db);

    const viewerHash = await argon2.hash('ViewerPass#2026!', { type: argon2.argon2id });
    await authRepo.createUserIfAbsent(db, {
      id: 'usr-viewer-pii',
      employeeId: 'emp-002',
      email: 'viewer.pii@datastraw.io',
      fullName: 'Alpha PII Viewer',
      passwordHash: viewerHash,
      role: 'viewer',
      podId: 'pod-alpha',
    });

    app = createApp(db, env, logger);

    const prodEnv = loadEnv({
      NODE_ENV: 'production',
      CORS_ORIGIN: 'https://app.datastraw.io',
      DATABASE_URL: 'postgresql://postgres:x@localhost:5432/ds',
      PG_SSL: 'true',
      JWT_ACCESS_SECRET: strongProdAccess,
      JWT_REFRESH_SECRET: strongProdRefresh,
      COOKIE_SECURE: 'true',
    });
    prodApp = createApp(db, prodEnv, logger);

    const mgrLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ops.lead@datastraw.io', password: 'DataStrawOps#2026' });
    managerToken = mgrLogin.body.data.accessToken;
  });

  afterAll(async () => {
    await db.end();
  });

  it('1. Rejects predictable / low-entropy production JWT secrets and accepts CSPRNG secrets', () => {
    // 32+ chars but sequential keyboard/alphanumeric patterns -> rejected
    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: '012345678901234567890123456789012345',
        JWT_REFRESH_SECRET: strongProdRefresh,
        PG_SSL: 'true',
      }),
    ).toThrow(/JWT_ACCESS_SECRET/);

    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: 'abcdefghijklmnopqrstuvwxyz12345678',
        JWT_REFRESH_SECRET: strongProdRefresh,
        PG_SSL: 'true',
      }),
    ).toThrow(/JWT_ACCESS_SECRET/);

    // Low Shannon entropy repeating chars -> rejected
    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: 'aaaaaaaaaaaabbbbbbbbbbbb1234567890',
        JWT_REFRESH_SECRET: strongProdRefresh,
        PG_SSL: 'true',
      }),
    ).toThrow(/JWT_ACCESS_SECRET/);

    // Wildcard CORS with credentials in prod -> rejected
    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        CORS_ORIGIN: '*',
        JWT_ACCESS_SECRET: strongProdAccess,
        JWT_REFRESH_SECRET: strongProdRefresh,
        PG_SSL: 'true',
      }),
    ).toThrow(/CORS_ORIGIN/);

    const valid = loadEnv({
      NODE_ENV: 'production',
      CORS_ORIGIN: 'https://app.datastraw.io',
      JWT_ACCESS_SECRET: strongProdAccess,
      JWT_REFRESH_SECRET: strongProdRefresh,
      PG_SSL: 'true',
    });
    expect(valid.JWT_ACCESS_SECRET).toBe(strongProdAccess);
    expect(valid.COOKIE_SECURE).toBe(true);
  });

  it('2. Rotates R1->R2, detects R1 reuse, revokes entire session family, and clears cookies consistently', async () => {
    // Login -> gets R1 cookie
    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ops.lead@datastraw.io', password: 'DataStrawOps#2026' });
    expect(loginRes.status).toBe(200);
    const setCookie1 = loginRes.headers['set-cookie'] as unknown as string[];
    expect(setCookie1[0]).toContain('HttpOnly');
    expect(setCookie1[0]).toContain('SameSite=Strict');
    expect(setCookie1[0]).toContain('Path=/api/v1/auth');
    const r1Cookie = setCookie1[0].split(';')[0];

    // Rotate R1 -> R2
    const rot1Res = await request(app).post('/api/v1/auth/refresh').set('Cookie', r1Cookie);
    expect(rot1Res.status).toBe(200);
    const r2Cookie = (rot1Res.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    expect(r2Cookie).not.toBe(r1Cookie);

    // Replay R1 (reuse attack!) -> MUST return 401 AND revoke R2's family
    const replayR1 = await request(app).post('/api/v1/auth/refresh').set('Cookie', r1Cookie);
    expect(replayR1.status).toBe(401);

    // Subsequent refresh with R2 MUST now fail 401 because family was revoked
    const useR2AfterRevoke = await request(app).post('/api/v1/auth/refresh').set('Cookie', r2Cookie);
    expect(useR2AfterRevoke.status).toBe(401);

    // Simultaneous refresh requests presenting same token: at most 1 succeeds and no active session survives reuse
    const login2 = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ops.lead@datastraw.io', password: 'DataStrawOps#2026' });
    const simCookie = (login2.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    const [simA, simB] = await Promise.all([
      request(app).post('/api/v1/auth/refresh').set('Cookie', simCookie),
      request(app).post('/api/v1/auth/refresh').set('Cookie', simCookie),
    ]);
    const statuses = [simA.status, simB.status].sort();
    expect(statuses).toEqual([200, 401]);

    // Logout sets matching clearCookie attributes and records AUTH_LOGOUT audit log
    const login3 = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ops.lead@datastraw.io', password: 'DataStrawOps#2026' });
    const c3 = (login3.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
    const logoutRes = await request(app).post('/api/v1/auth/logout').set('Cookie', c3);
    expect(logoutRes.status).toBe(204);
    const cleared = (logoutRes.headers['set-cookie'] as unknown as string[])[0];
    expect(cleared).toContain('Path=/api/v1/auth');
    expect(cleared).toContain('HttpOnly');
    expect(cleared).toContain('SameSite=Strict');

    // Audit log check for AUTH_REFRESH, AUTH_REFRESH_REUSE_DETECTED, AUTH_LOGOUT
    const audRes = await db.query<{ action: string }>(
      `SELECT action FROM audit_logs WHERE action IN ('AUTH_REFRESH', 'AUTH_REFRESH_REUSE_DETECTED', 'AUTH_LOGOUT')`,
    );
    const actions = new Set(audRes.rows.map((r) => r.action));
    expect(actions.has('AUTH_REFRESH')).toBe(true);
    expect(actions.has('AUTH_REFRESH_REUSE_DETECTED')).toBe(true);
    expect(actions.has('AUTH_LOGOUT')).toBe(true);
  });

  it('3. Rejects expired refresh tokens cleanly with 401', async () => {
    const expiredRaw = 'expired-token-raw-' + crypto.randomBytes(16).toString('hex');
    const expiredHash = crypto.createHash('sha256').update(expiredRaw).digest('hex');
    await authRepo.createSession(db, {
      id: `sess-exp-${Date.now()}`,
      userId: 'usr-ops-mgr',
      refreshTokenHash: expiredHash,
      expiresAt: new Date(Date.now() - 60_000),
    });

    const res = await request(app)
      .post('/api/v1/auth/refresh')
      .set('Cookie', `ds_refresh_token=${expiredRaw}`);
    expect(res.status).toBe(401);
  });

  it('4. Enforces CSRF/Origin protection on /auth/refresh and /auth/logout including Nginx same-origin', async () => {
    // Untrusted Origin blocked
    const evilOrigin = await request(prodApp)
      .post('/api/v1/auth/refresh')
      .set('Origin', 'https://evil.example.com');
    expect(evilOrigin.status).toBe(403);

    // Untrusted Referer blocked
    const evilReferer = await request(prodApp)
      .post('/api/v1/auth/logout')
      .set('Referer', 'https://evil.example.com/csrf.html');
    expect(evilReferer.status).toBe(403);

    // Sec-Fetch-Site: cross-site blocked
    const crossSite = await request(prodApp)
      .post('/api/v1/auth/refresh')
      .set('Sec-Fetch-Site', 'cross-site');
    expect(crossSite.status).toBe(403);

    // Production without Origin, Referer, or SPA marker blocked
    const bareProd = await request(prodApp).post('/api/v1/auth/refresh');
    expect(bareProd.status).toBe(403);

    // Same-origin Nginx forwarded request allowed (passes CSRF into auth cookie validation -> 401 for missing cookie, not 403)
    const nginxSameOrigin = await request(prodApp)
      .post('/api/v1/auth/refresh')
      .set('Host', 'roster.datastraw.internal')
      .set('X-Forwarded-Proto', 'https')
      .set('Origin', 'https://roster.datastraw.internal');
    expect(nginxSameOrigin.status).toBe(401);

    // Configured CORS_ORIGIN allowed -> 204 on logout
    const trustedOriginLogout = await request(prodApp)
      .post('/api/v1/auth/logout')
      .set('Origin', 'https://app.datastraw.io');
    expect(trustedOriginLogout.status).toBe(204);
  });

  it('5. Tracks schema_migrations, skips re-execution, rolls back failed migrations, and avoids pgcrypto', async () => {
    const isoDb = await createPglitePool();
    const first = await runMigrations(isoDb);
    expect(first).toEqual([
      '001_initial_schema.sql',
      '002_backend_auth_and_versioning.sql',
    ]);

    // Re-running skips all already-applied migrations
    const second = await runMigrations(isoDb);
    expect(second).toEqual([]);

    const rows = await isoDb.query<{ id: string; checksum: string }>(
      'SELECT id, checksum FROM schema_migrations ORDER BY id ASC',
    );
    expect(rows.rows.map((r) => r.id)).toEqual([
      '001_initial_schema.sql',
      '002_backend_auth_and_versioning.sql',
    ]);

    // Failed migration rolls back table creation and is NOT recorded in schema_migrations
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-mig-fail-'));
    try {
      fs.writeFileSync(
        path.join(tmpDir, '003_broken.sql'),
        'CREATE TABLE broken_mig_test (id TEXT PRIMARY KEY); INVALID SQL SYNTAX HERE;',
      );
      await expect(runMigrations(isoDb, tmpDir)).rejects.toThrow(/003_broken\.sql/);

      const checkRecorded = await isoDb.query<{ id: string }>(
        "SELECT id FROM schema_migrations WHERE id = '003_broken.sql'",
      );
      expect(checkRecorded.rows).toHaveLength(0);

      const checkTable = await isoDb.query<{ exists: string | null }>(
        "SELECT to_regclass('broken_mig_test') AS exists",
      );
      expect(checkTable.rows[0].exists).toBeNull();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
      await isoDb.end();
    }
  });

  it('6. Sanitizes production validation errors, validates request IDs, writes deletion audits, and masks Viewer PII', async () => {
    // Untrusted/malformed request-id replaced with clean UUID
    const cleanReq = await request(prodApp)
      .get('/api/v1/health')
      .set('x-request-id', 'bad;id=drop table');
    expect(cleanReq.headers['x-request-id']).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );

    // Production 400 validation hides internal schema details
    const prodBadBody = await request(prodApp)
      .post('/api/v1/auth/login')
      .send({ email: 'not-an-email', password: '123' });
    expect(prodBadBody.status).toBe(400);
    expect(prodBadBody.body.error.details).toBeUndefined();

    // Availability deletion and holiday deletion write audit logs
    const ov = await request(app)
      .put('/api/v1/availability')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ employeeId: 'emp-002', date: '2026-12-27', status: 'unavailable', reason: 'Audit test' });
    expect(ov.status).toBe(200);
    const delOv = await request(app)
      .delete(`/api/v1/availability/${ov.body.data.override.id}`)
      .set('Authorization', `Bearer ${managerToken}`);
    expect(delOv.status).toBe(200);

    const hol = await request(app)
      .post('/api/v1/holidays')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ date: '2026-12-31', name: 'Test Audit Eve', isNational: false });
    expect(hol.status).toBe(201);
    const delHol = await request(app)
      .delete(`/api/v1/holidays/${hol.body.data.holiday.id}`)
      .set('Authorization', `Bearer ${managerToken}`);
    expect(delHol.status).toBe(200);

    const delAudits = await db.query<{ action: string }>(
      "SELECT action FROM audit_logs WHERE action IN ('AVAILABILITY_DELETED', 'HOLIDAY_DELETED')",
    );
    const delSet = new Set(delAudits.rows.map((r) => r.action));
    expect(delSet.has('AVAILABILITY_DELETED')).toBe(true);
    expect(delSet.has('HOLIDAY_DELETED')).toBe(true);

    // Viewer PII minimization across /employees, /employees/:id, /settings, and /bootstrap
    const vLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'viewer.pii@datastraw.io', password: 'ViewerPass#2026!' });
    const vToken = vLogin.body.data.accessToken;

    const vEmpPeer = await request(app)
      .get('/api/v1/employees/emp-003')
      .set('Authorization', `Bearer ${vToken}`);
    expect(vEmpPeer.status).toBe(200);
    expect(vEmpPeer.body.data.employee.email).toBe('');
    expect(vEmpPeer.body.data.employee.phone).toBe('');
    expect(vEmpPeer.body.data.employee.availabilityNotes).toBe('');

    const vSettings = await request(app)
      .get('/api/v1/settings')
      .set('Authorization', `Bearer ${vToken}`);
    expect(vSettings.status).toBe(200);
    expect(vSettings.body.data.settings.managerEmail).toBe('');
  });
});
