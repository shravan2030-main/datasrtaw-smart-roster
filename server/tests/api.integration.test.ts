import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { loadEnv } from '../src/config/env';
import { createLogger } from '../src/config/logger';
import { runMigrations } from '../src/db/migrate';
import type { DbPool } from '../src/db/types';
import { rosterRepo } from '../src/repositories/roster.repo';
import { seedDatabaseFromState } from '../src/scripts/seedDataLoader';
import { verifyDatabaseIntegrity } from '../src/scripts/verifyDatabase';
import { createPglitePool } from './pglitePool';

describe('DataStraw Roster Backend — PostgreSQL & REST API Integration Suite', () => {
  let db: DbPool;
  let app: ReturnType<typeof createApp>;
  let managerToken = '';
  let podAlphaToken = '';

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    const env = loadEnv();
    const logger = createLogger('test');
    db = await createPglitePool();
    await runMigrations(db);
    await seedDatabaseFromState(db);
    app = createApp(db, env, logger);
  });

  afterAll(async () => {
    await db.end();
  });

  it('1. Verifies database migration integrity, 32/15/4/4 counts, 80/20 split, and zero orphan FKs', async () => {
    const report = await verifyDatabaseIntegrity(db);
    expect(report.passed).toBe(true);
    expect(report.counts.employees).toBe(32);
    expect(report.counts.brands).toBe(15);
    expect(report.counts.pods).toBe(4);
    expect(report.counts.processes).toBe(4);
    expect(report.brandOwnership.singleResource).toBe(12);
    expect(report.brandOwnership.multiResource).toBe(3);
    expect(report.orphanForeignKeys).toBe(0);
    expect(report.duplicateAssignments).toBe(0);
    expect(report.latestPeriodCoveragePercent).toBe(95.6);
  });

  it('2. Authenticates Operations Manager and Pod Lead, rotates refresh tokens, and revokes on logout', async () => {
    // Bad password rejected
    const badRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ops.lead@datastraw.io', password: 'WrongPassword!' });
    expect(badRes.status).toBe(401);

    // Valid manager login + refresh cookie
    const agent = request.agent(app);
    const mgrRes = await agent
      .post('/api/v1/auth/login')
      .send({ email: 'ops.lead@datastraw.io', password: 'DataStrawOps#2026' });
    expect(mgrRes.status).toBe(200);
    expect(mgrRes.body.data.user.role).toBe('ops_manager');
    managerToken = mgrRes.body.data.accessToken;

    // /auth/me works
    const meRes = await request(app)
      .get('/api/v1/auth/me')
      .set('Authorization', `Bearer ${managerToken}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.data.user.email).toBe('ops.lead@datastraw.io');

    // Refresh token rotation
    const refRes = await agent.post('/api/v1/auth/refresh');
    expect(refRes.status).toBe(200);
    expect(refRes.body.data.accessToken).toBeTruthy();

    // Logout revokes session
    const outRes = await agent.post('/api/v1/auth/logout');
    expect(outRes.status).toBe(204);

    // Refresh after logout fails
    const afterLogout = await agent.post('/api/v1/auth/refresh');
    expect(afterLogout.status).toBe(401);

    // Pod Alpha lead login
    const podRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'aarav.mehta@datastraw.io', password: 'PodLead#2026' });
    expect(podRes.status).toBe(200);
    expect(podRes.body.data.user.role).toBe('pod_lead');
    expect(podRes.body.data.user.podId).toBe('pod-alpha');
    podAlphaToken = podRes.body.data.accessToken;
  });

  it('3. Enforces RBAC & Pod Lead authorization boundaries', async () => {
    // Unauthenticated request rejected
    const unauth = await request(app).get('/api/v1/employees');
    expect(unauth.status).toBe(401);

    // Pod Alpha lead CANNOT publish company roster (ops_manager only)
    const pubDenied = await request(app)
      .post('/api/v1/rosters/rp-2026-12-company/publish')
      .set('Authorization', `Bearer ${podAlphaToken}`)
      .send({ allowOpenConflicts: true });
    expect(pubDenied.status).toBe(403);

    // Pod Alpha lead CANNOT edit a Pod Beta employee (emp-010 Arjun Kapoor)
    const crossPod = await request(app)
      .patch('/api/v1/employees/emp-010')
      .set('Authorization', `Bearer ${podAlphaToken}`)
      .send({
        employeeCode: 'DS-110',
        fullName: 'Arjun Kapoor',
        email: 'arjun.kapoor@datastraw.io',
        podId: 'pod-beta',
        designation: 'Tampered',
        joiningDate: '2024-05-19',
      });
    expect(crossPod.status).toBe(403);
  });

  it('4. Performs CRUD for Employees, Brands, and Working Rules with PostgreSQL persistence', async () => {
    const createEmp = await request(app)
      .post('/api/v1/employees')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        id: 'emp-api-test',
        employeeCode: 'DS-901',
        fullName: 'API Integration Specialist',
        email: 'api.spec@datastraw.io',
        phone: '+91 99999 00001',
        podId: 'pod-alpha',
        designation: 'CX Specialist',
        employmentStatus: 'active',
        preferredWeeklyOff: 0,
        joiningDate: '2026-12-01',
        publicHolidayAvailable: true,
        restrictedDaysOfWeek: [],
        availabilityNotes: 'Created via Supertest',
        compOffBalance: 0,
        processAssignments: [{ processId: 'proc-cs', brandId: null }],
      });
    expect(createEmp.status).toBe(201);
    expect(createEmp.body.data.employee.employeeCode).toBe('DS-901');

    const createBrand = await request(app)
      .post('/api/v1/brands')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        id: 'brand-api-test',
        brandCode: 'BRD-API',
        name: 'API Botanicals',
        description: 'Test brand',
        podId: 'pod-alpha',
        tier: 'standard',
        isActive: true,
        employeeAssignments: [{ employeeId: 'emp-api-test', roleType: 'dedicated' }],
        processAssignments: [{ employeeId: 'emp-api-test', processId: 'proc-cs' }],
      });
    expect(createBrand.status).toBe(201);

    const upsertRule = await request(app)
      .put('/api/v1/working-rules')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        brandId: 'brand-api-test',
        processId: 'proc-cs',
        operatingCalendar: '365_DAYS',
        minDailyStaffing: 1,
        isActive: true,
      });
    expect(upsertRule.status).toBe(200);
    expect(upsertRule.body.data.rule.operatingCalendar).toBe('365_DAYS');
  });

  it('5. Enforces optimistic concurrency control (409 Conflict) on concurrent roster modifications', async () => {
    const genRes = await request(app)
      .post('/api/v1/rosters/generate')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ month: 12, year: 2026, scope: 'company', podId: null });
    expect(genRes.status).toBe(201);
    const currentVersion: number = genRes.body.data.period.version;

    // First edit succeeds with expectedPeriodVersion
    const edit1 = await request(app)
      .patch('/api/v1/rosters/rp-2026-12-company/cells')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        employeeId: 'emp-008',
        date: '2026-12-15',
        status: 'weekly_off',
        allocations: [],
        overrideReason: 'Concurrent edit 1',
        expectedPeriodVersion: currentVersion,
      });
    expect(edit1.status).toBe(200);
    expect(edit1.body.data.period.version).toBe(currentVersion + 1);

    // Second edit with stale version by another manager session receives 409 Conflict
    const edit2Stale = await request(app)
      .patch('/api/v1/rosters/rp-2026-12-company/cells')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        employeeId: 'emp-008',
        date: '2026-12-16',
        status: 'weekly_off',
        allocations: [],
        overrideReason: 'Stale edit',
        expectedPeriodVersion: currentVersion,
      });
    expect(edit2Stale.status).toBe(409);
  });

  it('6. Rolls back entire transaction when mid-transaction error occurs during leave approval', async () => {
    const spy = vi
      .spyOn(rosterRepo, 'replacePeriodConflicts')
      .mockRejectedValueOnce(new Error('Simulated DB write failure mid-transaction'));

    const failRes = await request(app)
      .post('/api/v1/leaves/lv-005/approve')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({});
    expect(failRes.status).toBe(500);

    spy.mockRestore();

    // Verify Rahul's leave lv-005 remained 'pending' and Dec 22 assignment remained 'working'
    const leavesRes = await request(app)
      .get('/api/v1/leaves')
      .set('Authorization', `Bearer ${managerToken}`);
    const rahulLeave = leavesRes.body.data.leaves.find((l: { id: string }) => l.id === 'lv-005');
    expect(rahulLeave.status).toBe('pending');

    const rosterRes = await request(app)
      .get('/api/v1/rosters?month=12&year=2026&scope=company')
      .set('Authorization', `Bearer ${managerToken}`);
    const rahulDec22 = rosterRes.body.data.assignments.find(
      (a: { employeeId: string; date: string }) =>
        a.employeeId === 'emp-002' && a.date === '2026-12-22',
    );
    expect(rahulDec22.status).toBe('working');
  });

  it('7. Approves Rahul leave, resolves conflict within pod scope, and enforces company boundary', async () => {
    // Pod Alpha Lead generates Pod Alpha December 2026 roster
    const podGenRes = await request(app)
      .post('/api/v1/rosters/generate')
      .set('Authorization', `Bearer ${podAlphaToken}`)
      .send({ month: 12, year: 2026, scope: 'pod', podId: 'pod-alpha' });
    expect(podGenRes.status).toBe(201);

    // Manager approves Rahul's Dec 22-23 leave revalidating Pod Alpha roster
    const approveRes = await request(app)
      .post('/api/v1/leaves/lv-005/approve')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ rosterPeriodId: 'rp-2026-12-pod-alpha' });
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.data.impactedDates).toEqual(['2026-12-22', '2026-12-23']);
    expect(approveRes.body.data.newConflicts.length).toBe(6);

    // Pod Alpha Lead is DENIED company-wide conflict inspection (403)
    const deniedCompany = await request(app)
      .get('/api/v1/conflicts?rosterPeriodId=rp-2026-12-company')
      .set('Authorization', `Bearer ${podAlphaToken}`);
    expect(deniedCompany.status).toBe(403);

    // Second user (Pod Alpha Lead) observes AuraSkin conflicts in their Pod Alpha roster
    const podLeadConflicts = await request(app)
      .get('/api/v1/conflicts?rosterPeriodId=rp-2026-12-pod-alpha')
      .set('Authorization', `Bearer ${podAlphaToken}`);
    expect(podLeadConflicts.status).toBe(200);
    const dec22Conflict = podLeadConflicts.body.data.conflicts.find(
      (c: { brandId: string; date: string; status: string }) =>
        c.brandId === 'brand-01' && c.date === '2026-12-22' && c.status === 'open',
    );
    expect(dec22Conflict).toBeDefined();

    // Pod Alpha Lead resolves Dec 22 AuraSkin conflict with recommended Pod Alpha replacement
    const resolveRes = await request(app)
      .post(`/api/v1/conflicts/${dec22Conflict.id}/resolve`)
      .set('Authorization', `Bearer ${podAlphaToken}`)
      .send({
        replacementEmployeeId: dec22Conflict.recommendedEmployeeIds[0],
        coverAllBrandProcesses: true,
      });
    expect(resolveRes.status).toBe(200);

    // Manager queries Pod Alpha conflicts and observes Dec 22 AuraSkin conflict is resolved
    const mgrConflicts = await request(app)
      .get('/api/v1/conflicts?rosterPeriodId=rp-2026-12-pod-alpha')
      .set('Authorization', `Bearer ${managerToken}`);
    const remainingDec22 = mgrConflicts.body.data.conflicts.filter(
      (c: { brandId: string; date: string; status: string }) =>
        c.brandId === 'brand-01' && c.date === '2026-12-22' && c.status === 'open',
    );
    expect(remainingDec22).toHaveLength(0);
  });
});
