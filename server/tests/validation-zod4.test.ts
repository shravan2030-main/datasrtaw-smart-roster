import crypto from 'node:crypto';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from '../src/app';
import { loadEnv } from '../src/config/env';
import { createLogger } from '../src/config/logger';
import { runMigrations } from '../src/db/migrate';
import type { DbPool } from '../src/db/types';
import { createErrorHandler } from '../src/middleware/errorHandler';
import { validateBody, validateQuery } from '../src/middleware/validate';
import { seedDatabaseFromState } from '../src/scripts/seedDataLoader';
import { createPglitePool } from './pglitePool';

describe('Zod 4 Migration — Request Validation, Auth, Employee, Leave, Roster & Conflict Contracts', () => {
  let db: DbPool;
  let app: ReturnType<typeof createApp>;
  let managerToken = '';

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    const env = loadEnv();
    const logger = createLogger('test');
    db = await createPglitePool();
    await runMigrations(db);
    await seedDatabaseFromState(db);
    app = createApp(db, env, logger);

    const loginRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'ops.lead@datastraw.io', password: 'DataStrawOps#2026' });
    expect(loginRes.status).toBe(200);
    managerToken = loginRes.body.data.accessToken as string;
  });

  afterAll(async () => {
    await db.end();
  });

  it('1. Authentication validation: rejects malformed emails/short passwords with flattened fieldErrors and accepts valid login', async () => {
    const badRes = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'not-an-email', password: '123' });
    expect(badRes.status).toBe(400);
    expect(badRes.body.error.code).toBe('BAD_REQUEST');
    expect(badRes.body.error.details.fieldErrors.email).toBeDefined();
    expect(badRes.body.error.details.fieldErrors.password).toBeDefined();

    const emptyBodyRes = await request(app).post('/api/v1/auth/login').send({});
    expect(emptyBodyRes.status).toBe(400);
    expect(emptyBodyRes.body.error.details.fieldErrors.email).toBeDefined();
    expect(emptyBodyRes.body.error.details.fieldErrors.password).toBeDefined();
  });

  it('2. Employee management validation: enforces email, joiningDate regex, weekday bounds, defaults, and status patches', async () => {
    const invalidEmp = await request(app)
      .post('/api/v1/employees')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        employeeCode: 'X',
        fullName: 'A',
        email: 'bad-email',
        joiningDate: '18-12-2026',
        designation: 'Ops',
        restrictedDaysOfWeek: [9],
      });
    expect(invalidEmp.status).toBe(400);
    expect(invalidEmp.body.error.details.fieldErrors.employeeCode).toBeDefined();
    expect(invalidEmp.body.error.details.fieldErrors.fullName).toBeDefined();
    expect(invalidEmp.body.error.details.fieldErrors.email).toBeDefined();
    expect(invalidEmp.body.error.details.fieldErrors.joiningDate).toBeDefined();
    expect(invalidEmp.body.error.details.fieldErrors.restrictedDaysOfWeek).toBeDefined();

    // Valid payload relying on schema defaults (employmentStatus, phone, podId, restrictedDaysOfWeek, etc.)
    const createdEmp = await request(app)
      .post('/api/v1/employees')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        employeeCode: 'DS-ZOD-1',
        fullName: 'Zod Four Employee',
        email: 'zod4.emp@datastraw.io',
        podId: 'pod-alpha',
        designation: 'Operations Specialist',
        joiningDate: '2026-12-01',
      });
    expect(createdEmp.status).toBe(201);
    const empId = createdEmp.body.data.employee.id as string;
    expect(createdEmp.body.data.employee.employmentStatus).toBe('active');
    expect(createdEmp.body.data.employee.restrictedDaysOfWeek).toEqual([]);

    const badStatus = await request(app)
      .patch(`/api/v1/employees/${empId}/status`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ employmentStatus: 'retired' });
    expect(badStatus.status).toBe(400);
    expect(badStatus.body.error.details.fieldErrors.employmentStatus).toBeDefined();

    // Handles oversized constrained array payloads cleanly without memory exhaustion (GHSA-mrhx-c7xc-m3w5)
    const oversizedArray = Array.from({ length: 100_000 }, () => 8);
    const hugeInvalid = await request(app)
      .post('/api/v1/employees')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        employeeCode: 'DS-ZOD-2',
        fullName: 'Bounded Payload Check',
        email: 'zod4.bound@datastraw.io',
        designation: 'Operations Specialist',
        joiningDate: '2026-12-01',
        restrictedDaysOfWeek: oversizedArray,
      });
    expect(hugeInvalid.status).toBe(400);
    expect(hugeInvalid.body.error.details.fieldErrors.restrictedDaysOfWeek).toBeDefined();
  });

  it('3. Leave management validation: enforces date format, leaveType enum, endDate >= startDate refinement, and approval', async () => {
    const invertedDates = await request(app)
      .post('/api/v1/leaves')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        employeeId: 'emp-002',
        leaveType: 'planned',
        startDate: '2026-12-25',
        endDate: '2026-12-20',
        reason: 'Inverted test range',
      });
    expect(invertedDates.status).toBe(400);
    expect(invertedDates.body.error.details.fieldErrors.endDate).toContain(
      'endDate must be on or after startDate',
    );

    const badType = await request(app)
      .post('/api/v1/leaves')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        employeeId: 'emp-002',
        leaveType: 'sabbatical',
        startDate: '2026-12-20',
        endDate: '2026-12-21',
        reason: 'Invalid leave type',
      });
    expect(badType.status).toBe(400);
    expect(badType.body.error.details.fieldErrors.leaveType).toBeDefined();

    const validLeave = await request(app)
      .post('/api/v1/leaves')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        employeeId: 'emp-003',
        leaveType: 'casual',
        startDate: '2026-12-28',
        endDate: '2026-12-28',
        reason: 'Zod 4 valid leave',
      });
    expect(validLeave.status).toBe(201);
    const leaveId = validLeave.body.data.leave.id as string;

    const badApprove = await request(app)
      .post(`/api/v1/leaves/${leaveId}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ expectedVersion: 0 });
    expect(badApprove.status).toBe(400);
    expect(badApprove.body.error.details.fieldErrors.expectedVersion).toBeDefined();

    const okApprove = await request(app)
      .post(`/api/v1/leaves/${leaveId}/approve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ rosterPeriodId: 'rp-2026-12-company' });
    expect(okApprove.status).toBe(200);
  });

  it('4. Roster generation & cell update validation: validates month/year bounds, defaults scope, and validates cell patches', async () => {
    const badGen = await request(app)
      .post('/api/v1/rosters/generate')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ month: 13, year: 2020, scope: 'global' });
    expect(badGen.status).toBe(400);
    expect(badGen.body.error.details.fieldErrors.month).toBeDefined();
    expect(badGen.body.error.details.fieldErrors.year).toBeDefined();
    expect(badGen.body.error.details.fieldErrors.scope).toBeDefined();

    // Relies on schema defaults: scope='company', podId=null
    const okGen = await request(app)
      .post('/api/v1/rosters/generate')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ month: 2, year: 2027 });
    expect(okGen.status).toBe(201);
    expect(okGen.body.data.period.scope).toBe('company');

    const badCell = await request(app)
      .patch('/api/v1/rosters/rp-2026-12-company/cells')
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        employeeId: 'emp-008',
        date: '2026/12/20',
        status: 'on_vacation',
      });
    expect(badCell.status).toBe(400);
    expect(badCell.body.error.details.fieldErrors.date).toBeDefined();
    expect(badCell.body.error.details.fieldErrors.status).toBeDefined();
  });

  it('5. Conflict resolution validation: rejects invalid resolve/acknowledge payloads and executes valid conflict resolution', async () => {
    const conflictsRes = await request(app)
      .get('/api/v1/conflicts?rosterPeriodId=rp-2026-12-company')
      .set('Authorization', `Bearer ${managerToken}`);
    expect(conflictsRes.status).toBe(200);
    const openConflict = (
      conflictsRes.body.data.conflicts as Array<{
        id: string;
        status: string;
        recommendedEmployeeIds?: string[];
      }>
    ).find((c) => c.status === 'open' && (c.recommendedEmployeeIds?.length ?? 0) > 0);
    expect(openConflict).toBeDefined();

    const badResolve = await request(app)
      .post(`/api/v1/conflicts/${openConflict!.id}/resolve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ replacementEmployeeId: '', expectedPeriodVersion: -1 });
    expect(badResolve.status).toBe(400);
    expect(badResolve.body.error.details.fieldErrors.replacementEmployeeId).toBeDefined();
    expect(badResolve.body.error.details.fieldErrors.expectedPeriodVersion).toBeDefined();

    const okResolve = await request(app)
      .post(`/api/v1/conflicts/${openConflict!.id}/resolve`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({
        replacementEmployeeId: openConflict!.recommendedEmployeeIds![0],
        coverAllBrandProcesses: false,
      });
    expect(okResolve.status).toBe(200);
  });

  it('6. Middleware & environment validation: validateQuery, ZodError in errorHandler (dev vs prod), and loadEnv coercions', async () => {
    const logger = createLogger('test');
    const QuerySchema = z.object({
      month: z.coerce.number().int().min(1).max(12),
      scope: z.enum(['company', 'pod']).default('company'),
    });
    const BodySchema = z.object({
      email: z.email(),
    });

    const buildMiniApp = (isProd: boolean) => {
      const mini = express();
      mini.use(express.json());
      mini.get('/q', validateQuery(QuerySchema), (req, res) => {
        res.json({ query: req.query });
      });
      mini.post('/b', validateBody(BodySchema), (req, res) => {
        res.json({ body: req.body });
      });
      mini.get('/direct-zod', (_req, _res, next) => {
        try {
          BodySchema.parse({ email: 'not-valid' });
        } catch (err) {
          next(err);
        }
      });
      mini.use(createErrorHandler(logger, isProd));
      return mini;
    };

    const devApp = buildMiniApp(false);
    const prodApp = buildMiniApp(true);

    const qOk = await request(devApp).get('/q?month=12');
    expect(qOk.status).toBe(200);
    expect(qOk.body.query).toEqual({ month: 12, scope: 'company' });

    const qBad = await request(devApp).get('/q?month=99');
    expect(qBad.status).toBe(400);
    expect(qBad.body.error.message).toBe('Query parameter validation failed');
    expect(qBad.body.error.details.fieldErrors.month).toBeDefined();

    const directDev = await request(devApp).get('/direct-zod');
    expect(directDev.status).toBe(400);
    expect(directDev.body.error.details.fieldErrors.email).toBeDefined();

    const directProd = await request(prodApp).get('/direct-zod');
    expect(directProd.status).toBe(400);
    expect(directProd.body.error.details).toBeUndefined();

    const envRes = loadEnv({
      NODE_ENV: 'production',
      CORS_ORIGIN: 'https://roster.example.com',
      PG_SSL: 'true',
      PG_CA_CERT: '---CERT---',
      PG_POOL_MAX: '7',
      COOKIE_SECURE: 'true',
      JWT_ACCESS_SECRET: crypto.randomBytes(36).toString('base64url'),
      JWT_REFRESH_SECRET: crypto.randomBytes(36).toString('base64url'),
    });
    expect(envRes.PG_POOL_MAX).toBe(7);
    expect(envRes.PG_SSL).toBe(true);
    expect(envRes.COOKIE_SECURE).toBe(true);
  });
});
