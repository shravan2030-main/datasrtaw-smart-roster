import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../src/app';
import { loadEnv } from '../src/config/env';
import { createLogger } from '../src/config/logger';
import { runMigrations } from '../src/db/migrate';
import { createPgPool } from '../src/db/pool';
import type { DbPool } from '../src/db/types';
import { rosterRepo } from '../src/repositories/roster.repo';
import { seedDatabaseFromState } from '../src/scripts/seedDataLoader';

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

describe.skipIf(!TEST_DATABASE_URL)(
  'Phase 8 — Real PostgreSQL Multi-Connection Migration, Concurrency & HTTP Security Suite',
  () => {
    const schemaName = `ds_p8_${crypto.randomBytes(4).toString('hex')}`;
    let adminUrl = '';
    let scopedUrl = '';
    let dbA: DbPool;
    let dbB: DbPool;
    let app: ReturnType<typeof createApp>;
    let prodApp: ReturnType<typeof createApp>;
    let prodServer: http.Server;
    let prodBaseUrl = '';

    const strongAccess = crypto.randomBytes(48).toString('base64url');
    const strongRefresh = crypto.randomBytes(48).toString('base64url');

    beforeAll(async () => {
      adminUrl = TEST_DATABASE_URL!;
      const adminClient = new pg.Client({ connectionString: adminUrl });
      await adminClient.connect();
      await adminClient.query(`CREATE SCHEMA IF NOT EXISTS "${schemaName}"`);
      await adminClient.end();

      const u = new URL(TEST_DATABASE_URL!);
      u.searchParams.set('options', `-c search_path=${schemaName},public`);
      scopedUrl = u.toString();

      const testEnv = loadEnv({
        NODE_ENV: 'test',
        CORS_ORIGIN: 'http://localhost:5173',
        DATABASE_URL: scopedUrl,
        PG_POOL_MAX: '10',
      });
      dbA = createPgPool(testEnv);
      dbB = createPgPool(testEnv);

      await runMigrations(dbA);
      await seedDatabaseFromState(dbA);

      app = createApp(dbA, testEnv, createLogger('test'));

      const prodEnv = loadEnv({
        NODE_ENV: 'production',
        CORS_ORIGIN: 'https://trusted.datastraw.example',
        DATABASE_URL: scopedUrl,
        PG_SSL: 'true',
        JWT_ACCESS_SECRET: strongAccess,
        JWT_REFRESH_SECRET: strongRefresh,
        COOKIE_SECURE: 'true',
      });
      prodApp = createApp(dbB, prodEnv, createLogger('test'));
      await new Promise<void>((resolve) => {
        prodServer = prodApp.listen(0, '127.0.0.1', () => {
          const addr = prodServer.address();
          if (addr && typeof addr === 'object') {
            prodBaseUrl = `http://127.0.0.1:${addr.port}`;
          }
          resolve();
        });
      });
    });

    afterAll(async () => {
      if (prodServer) {
        await new Promise<void>((resolve) => prodServer.close(() => resolve()));
      }
      if (dbA) await dbA.end();
      if (dbB) await dbB.end();
      if (adminUrl) {
        const adminClient = new pg.Client({ connectionString: adminUrl });
        await adminClient.connect();
        await adminClient.query(`DROP SCHEMA IF EXISTS "${schemaName}" CASCADE`);
        await adminClient.end();
      }
    });

    it('1. Reports real PostgreSQL server version and preserves YYYY-MM-DD DATE strings cleanly', async () => {
      const verRes = await dbA.query<{ version: string; tz: string }>(
        'SELECT version(), current_setting(\'TIMEZONE\') AS tz',
      );
      expect(verRes.rows[0].version).toContain('PostgreSQL');

      const dateRes = await dbA.query<{
        joining_date: unknown;
        start_date: unknown;
        assign_date: unknown;
      }>(`
        SELECT
          (SELECT joining_date FROM employees WHERE id = 'emp-002') AS joining_date,
          (SELECT start_date FROM leaves WHERE id = 'lv-005') AS start_date,
          (SELECT date FROM roster_assignments WHERE employee_id = 'emp-002' AND date = '2026-12-22' LIMIT 1) AS assign_date
      `);
      expect(typeof dateRes.rows[0].joining_date).toBe('string');
      expect(dateRes.rows[0].start_date).toBe('2026-12-22');
      expect(dateRes.rows[0].assign_date).toBe('2026-12-22');
    });

    it('2. Verifies fresh, repeated, concurrent advisory-locked, rollback-on-failure, and checksum-mismatch migrations', async () => {
      // Fresh schema A -> applied both migrations
      const applied = await dbA.query<{ id: string; checksum: string }>(
        'SELECT id, checksum FROM schema_migrations ORDER BY id ASC',
      );
      expect(applied.rows.map((r) => r.id)).toEqual([
        '001_initial_schema.sql',
        '002_backend_auth_and_versioning.sql',
      ]);

      // Repeated migration on second connection pool skips cleanly
      const repeated = await runMigrations(dbB);
      expect(repeated).toEqual([]);

      // Isolated scratch migration directory for concurrency, rollback, and checksum tests
      const migSchema = `${schemaName}_mig`;
      const admin = new pg.Client({ connectionString: adminUrl });
      await admin.connect();
      await admin.query(`CREATE SCHEMA IF NOT EXISTS "${migSchema}"`);
      await admin.end();

      const u = new URL(adminUrl);
      u.searchParams.set('options', `-c search_path=${migSchema},public`);
      const migPool1 = createPgPool(
        loadEnv({ NODE_ENV: 'test', DATABASE_URL: u.toString(), PG_POOL_MAX: '4' }),
      );
      const migPool2 = createPgPool(
        loadEnv({ NODE_ENV: 'test', DATABASE_URL: u.toString(), PG_POOL_MAX: '4' }),
      );
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-pg-mig-'));

      try {
        fs.writeFileSync(
          path.join(tmpDir, '001_slow_create.sql'),
          'SELECT pg_sleep(0.35); CREATE TABLE conc_mig_table (id TEXT PRIMARY KEY);',
        );

        // Concurrent migration attempts across 2 independent pg pools
        const [r1, r2] = await Promise.all([
          runMigrations(migPool1, tmpDir),
          runMigrations(migPool2, tmpDir),
        ]);
        const nonEmpty = [r1, r2].filter((arr) => arr.length > 0);
        const empty = [r1, r2].filter((arr) => arr.length === 0);
        expect(nonEmpty).toEqual([['001_slow_create.sql']]);
        expect(empty).toEqual([[]]);

        // Migration failure & rollback: bad SQL rolls back table and does NOT record row
        fs.writeFileSync(
          path.join(tmpDir, '002_fail.sql'),
          'CREATE TABLE should_rollback_tbl (id INT); THIS IS INVALID SQL;',
        );
        await expect(runMigrations(migPool1, tmpDir)).rejects.toThrow(/002_fail\.sql/);
        const checkBadTable = await migPool1.query<{ reg: string | null }>(
          "SELECT to_regclass('should_rollback_tbl')::text AS reg",
        );
        expect(checkBadTable.rows[0].reg).toBeNull();
        const checkRecorded = await migPool1.query<{ id: string }>(
          "SELECT id FROM schema_migrations WHERE id = '002_fail.sql'",
        );
        expect(checkRecorded.rows).toHaveLength(0);

        // Remove failing file and mutate applied 001 -> checksum mismatch detected
        fs.unlinkSync(path.join(tmpDir, '002_fail.sql'));
        fs.writeFileSync(
          path.join(tmpDir, '001_slow_create.sql'),
          'CREATE TABLE conc_mig_table (id TEXT PRIMARY KEY, extra TEXT);',
        );
        await expect(runMigrations(migPool1, tmpDir)).rejects.toThrow(/checksum mismatch/i);
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
        await migPool1.end();
        await migPool2.end();
        const cleanup = new pg.Client({ connectionString: adminUrl });
        await cleanup.connect();
        await cleanup.query(`DROP SCHEMA IF EXISTS "${migSchema}" CASCADE`);
        await cleanup.end();
      }
    });

    it('3. Enforces parallel 409 Conflict between two managers editing the same roster without silent overwrite', async () => {
      const [mgrA, mgrB] = await Promise.all([
        request(app)
          .post('/api/v1/auth/login')
          .send({ email: 'ops.lead@datastraw.io', password: 'DataStrawOps#2026' }),
        request(app)
          .post('/api/v1/auth/login')
          .send({ email: 'ops.lead@datastraw.io', password: 'DataStrawOps#2026' }),
      ]);
      const tokenA = mgrA.body.data.accessToken as string;
      const tokenB = mgrB.body.data.accessToken as string;

      const rosterRes = await request(app)
        .get('/api/v1/rosters?month=12&year=2026&scope=company')
        .set('Authorization', `Bearer ${tokenA}`);
      const periodVersion = rosterRes.body.data.period.version as number;

      const [editA, editB] = await Promise.all([
        request(app)
          .patch('/api/v1/rosters/rp-2026-12-company/cells')
          .set('Authorization', `Bearer ${tokenA}`)
          .send({
            employeeId: 'emp-008',
            date: '2026-12-18',
            status: 'weekly_off',
            allocations: [],
            overrideReason: 'RealPG Manager A edit',
            expectedPeriodVersion: periodVersion,
          }),
        request(app)
          .patch('/api/v1/rosters/rp-2026-12-company/cells')
          .set('Authorization', `Bearer ${tokenB}`)
          .send({
            employeeId: 'emp-008',
            date: '2026-12-19',
            status: 'weekly_off',
            allocations: [],
            overrideReason: 'RealPG Manager B stale edit',
            expectedPeriodVersion: periodVersion,
          }),
      ]);

      expect([editA.status, editB.status].sort()).toEqual([200, 409]);

      const audits = await dbA.query<{ id: string }>(
        "SELECT id FROM audit_logs WHERE action = 'ROSTER_CELL_UPDATED' AND after_state::text LIKE '%RealPG Manager%'",
      );
      expect(audits.rows).toHaveLength(1);
    });

    it('4. Handles simultaneous leave approval & roster edit, plus employee-revalidation advisory lock contention', async () => {
      const login = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'ops.lead@datastraw.io', password: 'DataStrawOps#2026' });
      const token = login.body.data.accessToken as string;

      const beforePeriod = await rosterRepo.findPeriodById(dbA, 'rp-2026-12-company');
      const v0 = beforePeriod!.version;

      // Simultaneous leave approval (lv-005 Rahul) + roster cell modification + employee update triggering revalidateAllPeriodsInTx
      const [leaveRes, cellRes, empRes] = await Promise.all([
        request(app)
          .post('/api/v1/leaves/lv-005/approve')
          .set('Authorization', `Bearer ${token}`)
          .send({ rosterPeriodId: 'rp-2026-12-company' }),
        request(app)
          .patch('/api/v1/rosters/rp-2026-12-company/cells')
          .set('Authorization', `Bearer ${token}`)
          .send({
            employeeId: 'emp-008',
            date: '2026-12-20',
            status: 'weekly_off',
            allocations: [],
            overrideReason: 'Parallel advisory contention check',
          }),
        request(app)
          .patch('/api/v1/employees/emp-004')
          .set('Authorization', `Bearer ${token}`)
          .send({
            employeeCode: 'DS-104',
            fullName: 'Vikram Joshi',
            email: 'vikram.joshi@datastraw.io',
            podId: 'pod-alpha',
            designation: 'Brand Operations Specialist',
            joiningDate: '2024-09-02',
            availabilityNotes: 'Contention update test',
          }),
      ]);

      expect(leaveRes.status).toBe(200);
      expect(cellRes.status).toBe(200);
      expect(empRes.status).toBe(200);

      const afterPeriod = await rosterRepo.findPeriodById(dbA, 'rp-2026-12-company');
      expect(afterPeriod!.version).toBe(v0 + 3);

      const dec20Res = await dbA.query<{ status: string }>(
        "SELECT status FROM roster_assignments WHERE roster_period_id = 'rp-2026-12-company' AND employee_id = 'emp-008' AND date = '2026-12-20'",
      );
      expect(dec20Res.rows[0].status).toBe('weekly_off');
    });

    it('5. Enforces concurrent refresh-token serialization, replay family revocation, and transaction rollback', async () => {
      // Concurrent refresh requests presenting same token R1 over real Postgres connections
      const login1 = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'ops.lead@datastraw.io', password: 'DataStrawOps#2026' });
      const r1Cookie = (login1.headers['set-cookie'] as unknown as string[])[0].split(';')[0];

      const [ref1, ref2] = await Promise.all([
        request(app).post('/api/v1/auth/refresh').set('Cookie', r1Cookie),
        request(app).post('/api/v1/auth/refresh').set('Cookie', r1Cookie),
      ]);
      expect([ref1.status, ref2.status].sort()).toEqual([200, 401]);

      // The rotated R2 token minted by the winner MUST now be revoked because the loser hit R1 reuse!
      const winner = ref1.status === 200 ? ref1 : ref2;
      const r2Cookie = (winner.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
      const useR2 = await request(app).post('/api/v1/auth/refresh').set('Cookie', r2Cookie);
      expect(useR2.status).toBe(401);

      // Sequential replay R1->R2 -> replay R1 revokes R2
      const login2 = await request(app)
        .post('/api/v1/auth/login')
        .send({ email: 'ops.lead@datastraw.io', password: 'DataStrawOps#2026' });
      const sCookie1 = (login2.headers['set-cookie'] as unknown as string[])[0].split(';')[0];
      const rot = await request(app).post('/api/v1/auth/refresh').set('Cookie', sCookie1);
      expect(rot.status).toBe(200);
      const sCookie2 = (rot.headers['set-cookie'] as unknown as string[])[0].split(';')[0];

      const replay = await request(app).post('/api/v1/auth/refresh').set('Cookie', sCookie1);
      expect(replay.status).toBe(401);
      const afterFamilyRevoke = await request(app).post('/api/v1/auth/refresh').set('Cookie', sCookie2);
      expect(afterFamilyRevoke.status).toBe(401);

      // Induced failure mid-transaction rolls back PostgreSQL writes cleanly
      const mgrToken = (
        await request(app)
          .post('/api/v1/auth/login')
          .send({ email: 'ops.lead@datastraw.io', password: 'DataStrawOps#2026' })
      ).body.data.accessToken as string;
      const submitLv = await request(app)
        .post('/api/v1/leaves')
        .set('Authorization', `Bearer ${mgrToken}`)
        .send({
          employeeId: 'emp-003',
          leaveType: 'casual',
          startDate: '2026-12-30',
          endDate: '2026-12-30',
          reason: 'Rollback real PG test',
        });
      expect(submitLv.status).toBe(201);
      const leaveId = submitLv.body.data.leave.id as string;

      const spy = vi
        .spyOn(rosterRepo, 'replacePeriodConflicts')
        .mockRejectedValueOnce(new Error('Induced PostgreSQL failure'));
      const failApprove = await request(app)
        .post(`/api/v1/leaves/${leaveId}/approve`)
        .set('Authorization', `Bearer ${mgrToken}`)
        .send({ rosterPeriodId: 'rp-2026-12-company' });
      expect(failApprove.status).toBe(500);
      spy.mockRestore();

      const checkLv = await dbA.query<{ status: string }>('SELECT status FROM leaves WHERE id = $1', [
        leaveId,
      ]);
      expect(checkLv.rows[0].status).toBe('pending');
    });

    it('6. Verifies live HTTP security: cookie attributes, CORS preflight, Origin rejection, rate limit, and prod errors', async () => {
      // Login cookie flags in production mode
      const loginHttp = await fetch(`${prodBaseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Origin: 'https://trusted.datastraw.example',
        },
        body: JSON.stringify({ email: 'ops.lead@datastraw.io', password: 'DataStrawOps#2026' }),
      });
      expect(loginHttp.status).toBe(200);
      const setCookieHeader = loginHttp.headers.get('set-cookie') ?? '';
      expect(setCookieHeader).toContain('HttpOnly');
      expect(setCookieHeader).toContain('Secure');
      expect(setCookieHeader).toContain('SameSite=Strict');
      expect(setCookieHeader).toContain('Path=/api/v1/auth');

      // CORS preflight trusted vs untrusted
      const corsTrusted = await fetch(`${prodBaseUrl}/api/v1/employees`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://trusted.datastraw.example',
          'Access-Control-Request-Method': 'GET',
        },
      });
      expect(corsTrusted.headers.get('access-control-allow-origin')).toBe(
        'https://trusted.datastraw.example',
      );

      const corsUntrusted = await fetch(`${prodBaseUrl}/api/v1/employees`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://evil.attacker.example',
          'Access-Control-Request-Method': 'GET',
        },
      });
      expect(corsUntrusted.headers.get('access-control-allow-origin')).toBeNull();

      // Untrusted Origin blocked on /auth/refresh and /auth/logout
      const csrfBlocked = await fetch(`${prodBaseUrl}/api/v1/auth/refresh`, {
        method: 'POST',
        headers: { Origin: 'https://evil.attacker.example' },
      });
      expect(csrfBlocked.status).toBe(403);

      // Prod validation error sanitization (no details leaked)
      const prodBad = await fetch(`${prodBaseUrl}/api/v1/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'invalid', password: '1' }),
      });
      expect(prodBad.status).toBe(400);
      const prodBadJson = (await prodBad.json()) as { error: { details?: unknown } };
      expect(prodBadJson.error.details).toBeUndefined();

      // Rate limit triggers 429 on real HTTP prod endpoint (limit is 20 req/min)
      let hit429 = false;
      for (let i = 0; i < 25; i++) {
        const res = await fetch(`${prodBaseUrl}/api/v1/auth/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ email: 'ops.lead@datastraw.io', password: 'WrongPassword!' }),
        });
        if (res.status === 429) {
          hit429 = true;
          break;
        }
      }
      expect(hit429).toBe(true);
    });

    it('7. Enforces PostgreSQL least-privilege roles: runtime role runs full app APIs while DDL/schema_migrations are denied', async () => {
      const suffix = crypto.randomBytes(3).toString('hex');
      const lpDb = `ds_lp_${suffix}`;
      const migratorRole = `ds_migrator_${suffix}`;
      const runtimeRole = `ds_runtime_${suffix}`;
      const migratorPass = crypto.randomBytes(18).toString('base64url');
      const runtimePass = crypto.randomBytes(18).toString('base64url');

      const clusterAdmin = new pg.Client({ connectionString: adminUrl });
      await clusterAdmin.connect();

      let dbAdmin: pg.Client | null = null;
      let migratorPool: DbPool | null = null;
      let runtimePool: DbPool | null = null;

      try {
        await clusterAdmin.query(
          `CREATE ROLE "${migratorRole}" WITH LOGIN PASSWORD '${migratorPass}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION`,
        );
        await clusterAdmin.query(
          `CREATE ROLE "${runtimeRole}" WITH LOGIN PASSWORD '${runtimePass}' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT`,
        );
        await clusterAdmin.query(`CREATE DATABASE "${lpDb}"`);

        const dbAdminUrlObj = new URL(adminUrl);
        dbAdminUrlObj.pathname = `/${lpDb}`;
        dbAdmin = new pg.Client({ connectionString: dbAdminUrlObj.toString() });
        await dbAdmin.connect();

        // Exact role bootstrap equivalent to deploy/postgres/000_roles_and_privileges.sql
        await dbAdmin.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
        await dbAdmin.query(`REVOKE ALL ON DATABASE "${lpDb}" FROM PUBLIC`);
        await dbAdmin.query(`GRANT CONNECT, TEMP ON DATABASE "${lpDb}" TO "${migratorRole}"`);
        await dbAdmin.query(`GRANT USAGE, CREATE ON SCHEMA public TO "${migratorRole}"`);
        await dbAdmin.query(`ALTER SCHEMA public OWNER TO "${migratorRole}"`);
        await dbAdmin.query(`GRANT CONNECT ON DATABASE "${lpDb}" TO "${runtimeRole}"`);
        await dbAdmin.query(`GRANT USAGE ON SCHEMA public TO "${runtimeRole}"`);
        await dbAdmin.query(
          `ALTER DEFAULT PRIVILEGES FOR ROLE "${migratorRole}" IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO "${runtimeRole}"`,
        );
        await dbAdmin.query(
          `ALTER DEFAULT PRIVILEGES FOR ROLE "${migratorRole}" IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO "${runtimeRole}"`,
        );
        await dbAdmin.end();
        dbAdmin = null;

        const buildRoleUrl = (user: string, pass: string) => {
          const u = new URL(adminUrl);
          u.username = user;
          u.password = pass;
          u.pathname = `/${lpDb}`;
          u.searchParams.delete('options');
          return u.toString();
        };

        const migratorEnv = loadEnv({
          NODE_ENV: 'test',
          DATABASE_URL: buildRoleUrl(migratorRole, migratorPass),
          PG_POOL_MAX: '5',
        });
        migratorPool = createPgPool(migratorEnv);
        await runMigrations(migratorPool);
        await seedDatabaseFromState(migratorPool);
        // Post-migration lockdown of schema_migrations as migrator
        await migratorPool.query(`REVOKE ALL ON TABLE public.schema_migrations FROM "${runtimeRole}"`);
        await migratorPool.end();
        migratorPool = null;

        const runtimeEnv = loadEnv({
          NODE_ENV: 'test',
          CORS_ORIGIN: 'http://localhost:5173',
          DATABASE_URL: buildRoleUrl(runtimeRole, runtimePass),
          PG_POOL_MAX: '10',
        });
        runtimePool = createPgPool(runtimeEnv);

        // 1) Table ownership belongs strictly to migratorRole, never runtimeRole
        const owners = await runtimePool.query<{ tablename: string; tableowner: string }>(
          "SELECT tablename, tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename IN ('employees', 'roster_periods', 'users')",
        );
        expect(owners.rows).toHaveLength(3);
        for (const row of owners.rows) {
          expect(row.tableowner).toBe(migratorRole);
        }

        // 2) Runtime role CANNOT execute DDL, alter existing tables, read schema_migrations, or run migrations
        await expect(runtimePool.query('CREATE TABLE p9_unauth (id INT)')).rejects.toThrow(
          /permission denied/i,
        );
        await expect(
          runtimePool.query('ALTER TABLE employees ADD COLUMN p9_hacked TEXT'),
        ).rejects.toThrow(/must be owner|permission denied/i);
        await expect(runtimePool.query('SELECT id FROM schema_migrations')).rejects.toThrow(
          /permission denied/i,
        );

        const tmpMigDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ds-lp-mig-'));
        try {
          fs.writeFileSync(
            path.join(tmpMigDir, '999_unauth.sql'),
            'CREATE TABLE p9_mig_should_fail (id INT);',
          );
          await expect(runMigrations(runtimePool, tmpMigDir)).rejects.toThrow(
            /permission denied/i,
          );
        } finally {
          fs.rmSync(tmpMigDir, { recursive: true, force: true });
        }

        // 3) Full Express API lifecycle runs cleanly exclusively as the least-privilege runtime role
        const runtimeApp = createApp(runtimePool, runtimeEnv, createLogger('test'));
        const loginRes = await request(runtimeApp)
          .post('/api/v1/auth/login')
          .send({ email: 'ops.lead@datastraw.io', password: 'DataStrawOps#2026' });
        expect(loginRes.status).toBe(200);
        const token = loginRes.body.data.accessToken as string;
        const rawSetCookies = loginRes.headers['set-cookie'] as unknown as string[] | string | undefined;
        const setCookies = Array.isArray(rawSetCookies)
          ? rawSetCookies
          : rawSetCookies
            ? [rawSetCookies]
            : [];
        expect(setCookies.length).toBeGreaterThan(0);
        const refreshCookie = setCookies[0].split(';')[0];

        const bootRes = await request(runtimeApp)
          .get('/api/v1/bootstrap')
          .set('Authorization', `Bearer ${token}`);
        expect(bootRes.status).toBe(200);
        expect(bootRes.body.data.employees.length).toBe(32);

        const createEmpRes = await request(runtimeApp)
          .post('/api/v1/employees')
          .set('Authorization', `Bearer ${token}`)
          .send({
            employeeCode: 'DS-991',
            fullName: 'Least Privilege Probe',
            email: 'lp.probe@datastraw.io',
            podId: 'pod-alpha',
            designation: 'Operations Specialist',
            joiningDate: '2026-12-01',
          });
        expect(createEmpRes.status).toBe(201);

        const genRes = await request(runtimeApp)
          .post('/api/v1/rosters/generate')
          .set('Authorization', `Bearer ${token}`)
          .send({ month: 1, year: 2027, scope: 'company', podId: null });
        expect(genRes.status).toBe(201);

        const decRosterRes = await request(runtimeApp)
          .get('/api/v1/rosters?month=12&year=2026&scope=company')
          .set('Authorization', `Bearer ${token}`);
        expect(decRosterRes.status).toBe(200);
        const decVersion = decRosterRes.body.data.period.version as number;

        const patchCellRes = await request(runtimeApp)
          .patch('/api/v1/rosters/rp-2026-12-company/cells')
          .set('Authorization', `Bearer ${token}`)
          .send({
            employeeId: 'emp-008',
            date: '2026-12-20',
            status: 'weekly_off',
            allocations: [],
            overrideReason: 'Runtime role cell test',
            expectedPeriodVersion: decVersion,
          });
        expect(patchCellRes.status).toBe(200);

        const leaveApproveRes = await request(runtimeApp)
          .post('/api/v1/leaves/lv-005/approve')
          .set('Authorization', `Bearer ${token}`)
          .send({ rosterPeriodId: 'rp-2026-12-company' });
        expect(leaveApproveRes.status).toBe(200);

        const conflictsRes = await request(runtimeApp)
          .get('/api/v1/conflicts?rosterPeriodId=rp-2026-12-company')
          .set('Authorization', `Bearer ${token}`);
        expect(conflictsRes.status).toBe(200);
        const resolvableConflict = (
          conflictsRes.body.data.conflicts as Array<{
            id: string;
            status: string;
            recommendedEmployeeIds?: string[];
          }>
        ).find(
          (c) =>
            c.status === 'open' &&
            Array.isArray(c.recommendedEmployeeIds) &&
            c.recommendedEmployeeIds.length > 0,
        );
        expect(resolvableConflict).toBeDefined();

        const resolveRes = await request(runtimeApp)
          .post(`/api/v1/conflicts/${resolvableConflict!.id}/resolve`)
          .set('Authorization', `Bearer ${token}`)
          .send({
            replacementEmployeeId: resolvableConflict!.recommendedEmployeeIds![0],
            coverAllBrandProcesses: false,
          });
        expect(resolveRes.status).toBe(200);

        const publishRes = await request(runtimeApp)
          .post('/api/v1/rosters/rp-2026-12-company/publish')
          .set('Authorization', `Bearer ${token}`)
          .send({ allowOpenConflicts: true });
        expect(publishRes.status).toBe(200);

        const refreshRes = await request(runtimeApp)
          .post('/api/v1/auth/refresh')
          .set('Origin', 'http://localhost:5173')
          .set('Cookie', refreshCookie);
        expect(refreshRes.status).toBe(200);
        const rawNewCookies = refreshRes.headers['set-cookie'] as unknown as string[] | string | undefined;
        const newCookies = Array.isArray(rawNewCookies)
          ? rawNewCookies
          : rawNewCookies
            ? [rawNewCookies]
            : [];
        const newCookie = newCookies[0].split(';')[0];

        const logoutRes = await request(runtimeApp)
          .post('/api/v1/auth/logout')
          .set('Origin', 'http://localhost:5173')
          .set('Cookie', newCookie);
        expect(logoutRes.status).toBe(204);
      } finally {
        if (dbAdmin) await dbAdmin.end().catch(() => {});
        if (migratorPool) await migratorPool.end().catch(() => {});
        if (runtimePool) await runtimePool.end().catch(() => {});
        await clusterAdmin.query(`DROP DATABASE IF EXISTS "${lpDb}" WITH (FORCE)`).catch(() => {});
        await clusterAdmin.query(`DROP ROLE IF EXISTS "${runtimeRole}"`).catch(() => {});
        await clusterAdmin.query(`DROP ROLE IF EXISTS "${migratorRole}"`).catch(() => {});
        await clusterAdmin.end();
      }
    });
  },
);
