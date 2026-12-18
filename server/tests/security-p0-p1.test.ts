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
import { buildPgSslConfig, PG_DATE_OID } from '../src/db/pool';
import type { DbPool } from '../src/db/types';
import { authRepo } from '../src/repositories/auth.repo';
import { toIsoDate } from '../src/repositories/mappers';
import { resetUserPasswordExplicit, seedDatabaseFromState } from '../src/scripts/seedDataLoader';
import { createPglitePool } from './pglitePool';

describe('Phase 7A + 7B — P0 Configuration, DATE, Seed Safety & Pod-Level Authorization', () => {
  let db: DbPool;
  let app: ReturnType<typeof createApp>;
  let managerToken = '';
  let podAlphaToken = '';
  let podBetaToken = '';
  let viewerScopedToken = '';
  let viewerUnassignedToken = '';

  const strongAccess = 'ProdAccessSecret#2026!VeryStrongRandomKey_A1B2C3';
  const strongRefresh = 'ProdRefreshSecret#2026!VeryStrongRandomKey_X9Y8Z7';

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    const env = loadEnv();
    const logger = createLogger('test');
    db = await createPglitePool();
    await runMigrations(db);
    await seedDatabaseFromState(db);

    const viewerHash = await argon2.hash('ViewerPass#2026!', { type: argon2.argon2id });
    await authRepo.createUserIfAbsent(db, {
      id: 'usr-viewer-alpha',
      employeeId: 'emp-002',
      email: 'viewer.alpha@datastraw.io',
      fullName: 'Alpha Viewer',
      passwordHash: viewerHash,
      role: 'viewer',
      podId: 'pod-alpha',
    });
    await authRepo.createUserIfAbsent(db, {
      id: 'usr-viewer-unassigned',
      employeeId: null,
      email: 'viewer.global@datastraw.io',
      fullName: 'Unassigned Viewer',
      passwordHash: viewerHash,
      role: 'viewer',
      podId: null,
    });

    app = createApp(db, env, logger);

    const mgrLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ops.lead@datastraw.io', password: 'DataStrawOps#2026' });
    managerToken = mgrLogin.body.data.accessToken;

    const alphaLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'aarav.mehta@datastraw.io', password: 'PodLead#2026' });
    podAlphaToken = alphaLogin.body.data.accessToken;

    const betaLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'priya.nair@datastraw.io', password: 'PodLead#2026' });
    expect(betaLogin.status).toBe(200);
    podBetaToken = betaLogin.body.data.accessToken;

    const vScoped = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'viewer.alpha@datastraw.io', password: 'ViewerPass#2026!' });
    viewerScopedToken = vScoped.body.data.accessToken;

    const vGlobal = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'viewer.global@datastraw.io', password: 'ViewerPass#2026!' });
    viewerUnassignedToken = vGlobal.body.data.accessToken;
  });

  afterAll(async () => {
    await db.end();
  });

  it('1. Fails fast when production JWT secrets, SSL, or cookie security are missing/weak', () => {
    expect(() => loadEnv({ NODE_ENV: 'production' })).toThrow(/JWT_ACCESS_SECRET/);
    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: 'short',
        JWT_REFRESH_SECRET: strongRefresh,
        PG_SSL: 'true',
      }),
    ).toThrow(/JWT_ACCESS_SECRET/);
    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: 'dev-access-secret-key-min-16-chars-only-for-local',
        JWT_REFRESH_SECRET: strongRefresh,
        PG_SSL: 'true',
      }),
    ).toThrow(/JWT_ACCESS_SECRET/);
    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: strongAccess,
        JWT_REFRESH_SECRET: strongAccess,
        PG_SSL: 'true',
      }),
    ).toThrow(/distinct/);
    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: strongAccess,
        JWT_REFRESH_SECRET: strongRefresh,
        PG_SSL: 'false',
      }),
    ).toThrow(/PG_SSL/);
    expect(() =>
      loadEnv({
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: strongAccess,
        JWT_REFRESH_SECRET: strongRefresh,
        PG_SSL: 'true',
        COOKIE_SECURE: 'false',
      }),
    ).toThrow(/COOKIE_SECURE/);

    const validProd = loadEnv({
      NODE_ENV: 'production',
      JWT_ACCESS_SECRET: strongAccess,
      JWT_REFRESH_SECRET: strongRefresh,
      PG_SSL: 'true',
    });
    expect(validProd.COOKIE_SECURE).toBe(true);
    expect(validProd.PG_SSL).toBe(true);

    // Database TLS: rejectUnauthorized must never be false, and missing CA bundle fails safely
    const sslDefault = buildPgSslConfig(validProd);
    expect(sslDefault?.rejectUnauthorized).toBe(true);
    expect(() =>
      buildPgSslConfig({ ...validProd, PG_CA_CERT_PATH: '/nonexistent/rds-ca.pem' }),
    ).toThrow(/not found/);

    const tmpPem = path.join(os.tmpdir(), `ds-test-ca-${Date.now()}.pem`);
    fs.writeFileSync(tmpPem, '-----BEGIN CERTIFICATE-----\nTEST\n-----END CERTIFICATE-----\n');
    try {
      const sslWithCa = buildPgSslConfig({ ...validProd, PG_CA_CERT_PATH: tmpPem });
      expect(sslWithCa?.rejectUnauthorized).toBe(true);
      expect(String(sslWithCa?.ca)).toContain('BEGIN CERTIFICATE');
    } finally {
      fs.unlinkSync(tmpPem);
    }
  });

  it('2. Seed safety: rejects missing prod passwords, preserves reset passwords and disabled accounts', async () => {
    const isolatedDb = await createPglitePool();
    await runMigrations(isolatedDb);

    // Production seed with empty users table and no explicit passwords MUST abort
    await expect(
      seedDatabaseFromState(isolatedDb, undefined, { isProduction: true }),
    ).rejects.toThrow(/Production seed aborted/);

    // Production seed succeeds with explicit strong passwords
    await seedDatabaseFromState(isolatedDb, undefined, {
      isProduction: true,
      managerPassword: 'ProdInitManager#2026!',
      podLeadPassword: 'ProdInitPodLead#2026!',
    });

    // Unauthorized password reset rejected
    await expect(
      resetUserPasswordExplicit(isolatedDb, {
        email: 'ops.lead@datastraw.io',
        newPassword: 'UpdatedMgrPass#2026!',
        authorizedBy: 'ops-sec',
        confirmationCode: 'WRONG',
      }),
    ).rejects.toThrow(/confirmation code/);

    // Explicit authorized password reset updates hash cleanly
    await resetUserPasswordExplicit(isolatedDb, {
      email: 'ops.lead@datastraw.io',
      newPassword: 'UpdatedMgrPass#2026!',
      authorizedBy: 'security-admin@datastraw.io',
      confirmationCode: 'CONFIRM_PASSWORD_RESET',
    });

    // Deactivate a pod lead account
    await isolatedDb.query("UPDATE users SET is_active = FALSE WHERE id = 'usr-lead-pod-alpha'");

    // Re-running normal seed MUST NOT overwrite UpdatedMgrPass or reactivate usr-lead-pod-alpha
    await seedDatabaseFromState(isolatedDb, undefined, { isProduction: true });

    const mgrRow = await authRepo.findUserByEmail(isolatedDb, 'ops.lead@datastraw.io');
    expect(mgrRow).toBeTruthy();
    expect(await argon2.verify(mgrRow!.passwordHash, 'UpdatedMgrPass#2026!')).toBe(true);
    expect(await argon2.verify(mgrRow!.passwordHash, 'ProdInitManager#2026!')).toBe(false);

    const deactivatedLead = await authRepo.findUserById(isolatedDb, 'usr-lead-pod-alpha');
    expect(deactivatedLead?.isActive).toBe(false);

    await isolatedDb.end();
  });

  it('3. PostgreSQL DATE values remain invariant YYYY-MM-DD strings across midnight, UTC, and UTC+05:30', async () => {
    // Verify OID 1082 string pass-through and Date boundary handling
    expect(PG_DATE_OID).toBe(1082);
    expect(toIsoDate('2026-12-22')).toBe('2026-12-22');
    expect(toIsoDate('2026-12-22T00:00:00.000Z')).toBe('2026-12-22');
    // Local midnight JS Date (simulates default node-postgres behavior in UTC+05:30)
    expect(toIsoDate(new Date(2026, 11, 22, 0, 0, 0, 0))).toBe('2026-12-22');
    // Explicit UTC midnight JS Date (even when local TZ is non-UTC)
    expect(toIsoDate(new Date('2026-12-01T00:00:00.000Z'))).toBe('2026-12-01');

    // Database round-trip across joining_date, leaves, availability, holidays, and assignments
    const res = await db.query<{
      joining_date: unknown;
      start_date: unknown;
      holiday_date: unknown;
      assign_date: unknown;
    }>(`
      SELECT
        (SELECT joining_date FROM employees WHERE id = 'emp-002') AS joining_date,
        (SELECT start_date FROM leaves WHERE id = 'lv-005') AS start_date,
        (SELECT date FROM public_holidays ORDER BY date ASC LIMIT 1) AS holiday_date,
        (SELECT date FROM roster_assignments WHERE employee_id = 'emp-002' AND date = '2026-12-22' LIMIT 1) AS assign_date
    `);
    expect(toIsoDate(res.rows[0].joining_date)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(toIsoDate(res.rows[0].start_date)).toBe('2026-12-22');
    expect(toIsoDate(res.rows[0].assign_date)).toBe('2026-12-22');
    expect(typeof res.rows[0].start_date).toBe('string');
  });

  it('4. Cross-pod employee updates: allows own pod, blocks destination pod move and foreign brand link', async () => {
    // Allowed: Pod Alpha Lead updates emp-003 (Pod Alpha) within Pod Alpha
    const ok = await request(app)
      .patch('/api/v1/employees/emp-003')
      .set('Authorization', `Bearer ${podAlphaToken}`)
      .send({
        employeeCode: 'DS-103',
        fullName: 'Ananya Deshmukh',
        email: 'ananya.deshmukh@datastraw.io',
        podId: 'pod-alpha',
        designation: 'Senior CX Associate',
        joiningDate: '2024-07-10',
        brandAssignments: [{ brandId: 'brand-02', roleType: 'dedicated' }],
        processAssignments: [{ processId: 'proc-cs', brandId: 'brand-02' }],
      });
    expect(ok.status).toBe(200);

    // Denied: Pod Alpha Lead tries to move emp-003 into pod-beta
    const moveOut = await request(app)
      .patch('/api/v1/employees/emp-003')
      .set('Authorization', `Bearer ${podAlphaToken}`)
      .send({
        employeeCode: 'DS-103',
        fullName: 'Ananya Deshmukh',
        email: 'ananya.deshmukh@datastraw.io',
        podId: 'pod-beta',
        designation: 'Senior CX Associate',
        joiningDate: '2024-07-10',
      });
    expect(moveOut.status).toBe(403);

    // Denied: Pod Alpha Lead tries to attach pod-beta brand (brand-06) to emp-003
    const crossBrand = await request(app)
      .patch('/api/v1/employees/emp-003')
      .set('Authorization', `Bearer ${podAlphaToken}`)
      .send({
        employeeCode: 'DS-103',
        fullName: 'Ananya Deshmukh',
        email: 'ananya.deshmukh@datastraw.io',
        podId: 'pod-alpha',
        designation: 'Senior CX Associate',
        joiningDate: '2024-07-10',
        brandAssignments: [{ brandId: 'brand-06', roleType: 'shared' }],
      });
    expect(crossBrand.status).toBe(403);
  });

  it('5. Cross-pod brand assignments: allows own pod employees, rejects foreign pod employees and pod changes', async () => {
    // Allowed: Pod Alpha Lead creates a brand assigned to emp-003 (pod-alpha)
    const ok = await request(app)
      .post('/api/v1/brands')
      .set('Authorization', `Bearer ${podAlphaToken}`)
      .send({
        id: 'brand-alpha-sec',
        brandCode: 'BRD-ASEC',
        name: 'Alpha Secure Brand',
        podId: 'pod-alpha',
        tier: 'standard',
        isActive: true,
        employeeAssignments: [{ employeeId: 'emp-003', roleType: 'dedicated' }],
        processAssignments: [{ employeeId: 'emp-003', processId: 'proc-cs' }],
      });
    expect(ok.status).toBe(201);

    // Denied: Pod Alpha Lead assigns Pod Beta employee (emp-010) to Alpha brand
    const crossEmp = await request(app)
      .put('/api/v1/brands/brand-alpha-sec')
      .set('Authorization', `Bearer ${podAlphaToken}`)
      .send({
        brandCode: 'BRD-ASEC',
        name: 'Alpha Secure Brand',
        podId: 'pod-alpha',
        tier: 'standard',
        isActive: true,
        employeeAssignments: [{ employeeId: 'emp-010', roleType: 'shared' }],
      });
    expect(crossEmp.status).toBe(403);

    // Denied: Pod Alpha Lead attempts to move brand-alpha-sec to pod-beta
    const moveBrand = await request(app)
      .put('/api/v1/brands/brand-alpha-sec')
      .set('Authorization', `Bearer ${podAlphaToken}`)
      .send({
        brandCode: 'BRD-ASEC',
        name: 'Alpha Secure Brand',
        podId: 'pod-beta',
        tier: 'standard',
        isActive: true,
      });
    expect(moveBrand.status).toBe(403);
  });

  it('6. Cross-pod availability deletion: allows own pod, blocks other pods', async () => {
    // Manager creates overrides in Alpha and Beta
    const alphaOv = await request(app)
      .put('/api/v1/availability')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ employeeId: 'emp-003', date: '2026-12-28', status: 'unavailable', reason: 'Alpha test' });
    const betaOv = await request(app)
      .put('/api/v1/availability')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ employeeId: 'emp-010', date: '2026-12-28', status: 'unavailable', reason: 'Beta test' });
    expect(alphaOv.status).toBe(200);
    expect(betaOv.status).toBe(200);

    // Denied: Pod Alpha Lead deletes Pod Beta override
    const denied = await request(app)
      .delete(`/api/v1/availability/${betaOv.body.data.override.id}`)
      .set('Authorization', `Bearer ${podAlphaToken}`);
    expect(denied.status).toBe(403);

    // Allowed: Pod Alpha Lead deletes Pod Alpha override
    const allowed = await request(app)
      .delete(`/api/v1/availability/${alphaOv.body.data.override.id}`)
      .set('Authorization', `Bearer ${podAlphaToken}`);
    expect(allowed.status).toBe(200);
  });

  it('7. Leave submission & approval: enforces pod isolation and blocks viewer writes', async () => {
    // Allowed: Pod Alpha Lead submits leave for Pod Alpha employee
    const ok = await request(app)
      .post('/api/v1/leaves')
      .set('Authorization', `Bearer ${podAlphaToken}`)
      .send({
        employeeId: 'emp-003',
        leaveType: 'casual',
        startDate: '2026-12-29',
        endDate: '2026-12-29',
        reason: 'Personal errand',
      });
    expect(ok.status).toBe(201);

    // Denied: Pod Alpha Lead submits leave for Pod Beta employee (emp-010)
    const crossLeave = await request(app)
      .post('/api/v1/leaves')
      .set('Authorization', `Bearer ${podAlphaToken}`)
      .send({
        employeeId: 'emp-010',
        leaveType: 'casual',
        startDate: '2026-12-29',
        endDate: '2026-12-29',
        reason: 'Cross-pod tamper',
      });
    expect(crossLeave.status).toBe(403);

    // Denied: Viewer CANNOT submit leave (even for own employeeId emp-002)
    const viewerWrite = await request(app)
      .post('/api/v1/leaves')
      .set('Authorization', `Bearer ${viewerScopedToken}`)
      .send({
        employeeId: 'emp-002',
        leaveType: 'casual',
        startDate: '2026-12-30',
        endDate: '2026-12-30',
        reason: 'Viewer write attempt',
      });
    expect(viewerWrite.status).toBe(403);

    // Denied: Pod Beta Lead cannot approve Pod Alpha's leave
    const crossApprove = await request(app)
      .post(`/api/v1/leaves/${ok.body.data.leave.id}/approve`)
      .set('Authorization', `Bearer ${podBetaToken}`)
      .send({});
    expect(crossApprove.status).toBe(403);
  });

  it('8 & 9. Cross-pod roster cells, conflict resolution & replacement employee ownership', async () => {
    // Ensure pod-alpha period exists
    const genAlpha = await request(app)
      .post('/api/v1/rosters/generate')
      .set('Authorization', `Bearer ${podAlphaToken}`)
      .send({ month: 12, year: 2026, scope: 'pod', podId: 'pod-alpha' });
    expect(genAlpha.status).toBe(201);

    // Denied: Pod Alpha Lead cannot edit company-wide period rp-2026-12-company
    const editCompany = await request(app)
      .patch('/api/v1/rosters/rp-2026-12-company/cells')
      .set('Authorization', `Bearer ${podAlphaToken}`)
      .send({
        employeeId: 'emp-003',
        date: '2026-12-10',
        status: 'weekly_off',
        allocations: [],
        overrideReason: 'Company tamper',
      });
    expect(editCompany.status).toBe(403);

    // Denied: Pod Alpha Lead cannot assign a pod-beta brand (brand-06) inside pod-alpha roster
    const foreignAlloc = await request(app)
      .patch('/api/v1/rosters/rp-2026-12-pod-alpha/cells')
      .set('Authorization', `Bearer ${podAlphaToken}`)
      .send({
        employeeId: 'emp-003',
        date: '2026-12-10',
        status: 'working',
        allocations: [{ brandId: 'brand-06', processId: 'proc-cs' }],
        overrideReason: 'Foreign brand injection',
      });
    expect(foreignAlloc.status).toBe(403);

    // Allowed: Pod Alpha Lead edits emp-003 inside rp-2026-12-pod-alpha with pod-alpha brand
    const validCell = await request(app)
      .patch('/api/v1/rosters/rp-2026-12-pod-alpha/cells')
      .set('Authorization', `Bearer ${podAlphaToken}`)
      .send({
        employeeId: 'emp-003',
        date: '2026-12-10',
        status: 'working',
        allocations: [{ brandId: 'brand-02', processId: 'proc-cs' }],
        overrideReason: 'Valid pod edit',
      });
    expect(validCell.status).toBe(200);

    // Seed an unbranded conflict in pod-alpha period to verify Pod Lead rejection
    await db.query(
      `INSERT INTO scheduling_conflicts (
         id, roster_period_id, severity, type, date, brand_id, process_id, employee_id,
         title, description, suggested_resolution, status
       ) VALUES (
         'conf-unbranded-test', 'rp-2026-12-pod-alpha', 'high', 'rule_violation', '2026-12-12',
         NULL, NULL, 'emp-003', 'Consecutive workday limit', 'Test unbranded conflict', 'Assign rest day', 'open'
       ) ON CONFLICT (id) DO NOTHING`,
    );

    const ackUnbrandedDenied = await request(app)
      .post('/api/v1/conflicts/conf-unbranded-test/acknowledge')
      .set('Authorization', `Bearer ${podAlphaToken}`)
      .send({ note: 'Attempted bypass' });
    expect(ackUnbrandedDenied.status).toBe(403);

    // Ops Manager CAN acknowledge unbranded conflict
    const ackUnbrandedMgr = await request(app)
      .post('/api/v1/conflicts/conf-unbranded-test/acknowledge')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ note: 'Manager reviewed' });
    expect(ackUnbrandedMgr.status).toBe(200);

    // Find an open branded conflict in rp-2026-12-pod-alpha
    const alphaConflictsRes = await request(app)
      .get('/api/v1/conflicts?rosterPeriodId=rp-2026-12-pod-alpha')
      .set('Authorization', `Bearer ${podAlphaToken}`);
    const brandedConflict = alphaConflictsRes.body.data.conflicts.find(
      (c: { brandId: string | null; status: string }) => c.brandId !== null && c.status === 'open',
    );
    expect(brandedConflict).toBeDefined();

    // Denied: Pod Alpha Lead CANNOT resolve their conflict using Pod Beta replacement employee (emp-010)
    const crossReplacement = await request(app)
      .post(`/api/v1/conflicts/${brandedConflict.id}/resolve`)
      .set('Authorization', `Bearer ${podAlphaToken}`)
      .send({ replacementEmployeeId: 'emp-010', coverAllBrandProcesses: false });
    expect(crossReplacement.status).toBe(403);

    // Allowed: Pod Alpha Lead resolves their conflict using Pod Alpha employee (emp-008)
    const validResolve = await request(app)
      .post(`/api/v1/conflicts/${brandedConflict.id}/resolve`)
      .set('Authorization', `Bearer ${podAlphaToken}`)
      .send({ replacementEmployeeId: 'emp-008', coverAllBrandProcesses: false });
    expect(validResolve.status).toBe(200);
  });

  it('10. Restricted reads: Pod Leads & Viewers are isolated to own pod; unassigned Viewer is blocked', async () => {
    // Manager sees all pods and employees
    const mgrBoot = await request(app)
      .get('/api/v1/bootstrap')
      .set('Authorization', `Bearer ${managerToken}`);
    expect(mgrBoot.status).toBe(200);
    expect(mgrBoot.body.data.pods.length).toBe(4);
    expect(mgrBoot.body.data.employees.length).toBe(32);

    // Pod Alpha Lead /bootstrap is filtered strictly to pod-alpha and pod-alpha periods only
    const alphaBoot = await request(app)
      .get('/api/v1/bootstrap')
      .set('Authorization', `Bearer ${podAlphaToken}`);
    expect(alphaBoot.status).toBe(200);
    expect(alphaBoot.body.data.pods.map((p: { id: string }) => p.id)).toEqual(['pod-alpha']);
    expect(
      alphaBoot.body.data.employees.every((e: { podId: string }) => e.podId === 'pod-alpha'),
    ).toBe(true);
    expect(
      alphaBoot.body.data.rosterPeriods.every(
        (rp: { scope: string; podId: string }) => rp.scope === 'pod' && rp.podId === 'pod-alpha',
      ),
    ).toBe(true);

    // Pod Alpha Lead blocked from Pod Beta employee, Pod Beta query, and company roster
    expect(
      (
        await request(app)
          .get('/api/v1/employees/emp-010')
          .set('Authorization', `Bearer ${podAlphaToken}`)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .get('/api/v1/employees?podId=pod-beta')
          .set('Authorization', `Bearer ${podAlphaToken}`)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .get('/api/v1/rosters?month=12&year=2026&scope=company')
          .set('Authorization', `Bearer ${podAlphaToken}`)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .get('/api/v1/rosters?month=12&year=2026&scope=pod&podId=pod-beta')
          .set('Authorization', `Bearer ${podAlphaToken}`)
      ).status,
    ).toBe(403);

    // Scoped Viewer: leaves restricted to own employeeId, peer phones redacted, cross-pod denied
    const viewerLeaves = await request(app)
      .get('/api/v1/leaves')
      .set('Authorization', `Bearer ${viewerScopedToken}`);
    expect(viewerLeaves.status).toBe(200);
    expect(
      viewerLeaves.body.data.leaves.every((l: { employeeId: string }) => l.employeeId === 'emp-002'),
    ).toBe(true);

    const viewerEmps = await request(app)
      .get('/api/v1/employees')
      .set('Authorization', `Bearer ${viewerScopedToken}`);
    expect(viewerEmps.status).toBe(200);
    const peerEmp = viewerEmps.body.data.employees.find((e: { id: string }) => e.id === 'emp-003');
    expect(peerEmp.phone).toBe('');

    expect(
      (
        await request(app)
          .get('/api/v1/rosters?month=12&year=2026&scope=company')
          .set('Authorization', `Bearer ${viewerScopedToken}`)
      ).status,
    ).toBe(403);

    // Unassigned Viewer blocked from restricted reads
    expect(
      (
        await request(app)
          .get('/api/v1/bootstrap')
          .set('Authorization', `Bearer ${viewerUnassignedToken}`)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .get('/api/v1/leaves')
          .set('Authorization', `Bearer ${viewerUnassignedToken}`)
      ).status,
    ).toBe(403);
    expect(
      (
        await request(app)
          .get('/api/v1/availability')
          .set('Authorization', `Bearer ${viewerUnassignedToken}`)
      ).status,
    ).toBe(403);
  });
});
