import { Router, type NextFunction, type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import type { AppEnv } from '../config/env';
import type { DbPool } from '../db/types';
import { createAuthenticateMiddleware } from '../middleware/authenticate';
import { requireRoles } from '../middleware/authorize';
import { requireTrustedOrigin } from '../middleware/csrfOrigin';
import { validateBody } from '../middleware/validate';
import { NotFoundError } from '../errors/AppError';
import { organizationRepo } from '../repositories/organization.repo';
import { rulesRepo } from '../repositories/rules.repo';
import { createAuthService } from '../services/auth.service';
import { createMasterService } from '../services/master.service';
import { createRosterService } from '../services/roster.service';
import {
  AvailabilityUpsertSchema,
  BrandActivePatchSchema,
  BrandUpsertSchema,
  ConflictAcknowledgeSchema,
  ConflictResolveSchema,
  EmployeeStatusPatchSchema,
  EmployeeUpsertSchema,
  HolidayCreateSchema,
  LeaveApproveSchema,
  LeaveCreateSchema,
  LeaveRejectSchema,
  LoginSchema,
  PodUpsertSchema,
  ProcessUpsertSchema,
  RosterCellPatchSchema,
  RosterGenerateSchema,
  RosterPublishSchema,
  SettingsPatchSchema,
  WorkingRuleUpsertSchema,
} from '../schemas';

const REFRESH_COOKIE = 'ds_refresh_token';

function getRefreshCookieOptions(env: AppEnv) {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'strict' as const,
    path: '/api/v1/auth',
  };
}

const paramStr = (val: string | string[] | undefined): string =>
  Array.isArray(val) ? val[0] ?? '' : val ?? '';

const asyncHandler =
  (fn: (req: Request, res: Response, next: NextFunction) => Promise<void>) =>
  (req: Request, res: Response, next: NextFunction) => {
    void fn(req, res, next).catch(next);
  };

export function createApiRouter(db: DbPool, env: AppEnv): Router {
  const router = Router();
  const authService = createAuthService(db, env);
  const masterService = createMasterService(db);
  const rosterService = createRosterService(db, env);
  const authenticate = createAuthenticateMiddleware(env);

  const authRateLimit = rateLimit({
    windowMs: 60_000,
    max: env.NODE_ENV === 'test' ? 1000 : 20,
    standardHeaders: true,
    legacyHeaders: false,
  });

  // Health Check
  router.get('/health', async (_req, res) => {
    try {
      await db.query('SELECT 1');
      res.json({
        status: 'ok',
        database: 'connected',
        uptimeSeconds: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
      });
    } catch {
      res.status(503).json({
        status: 'degraded',
        database: 'disconnected',
        timestamp: new Date().toISOString(),
      });
    }
  });

  // ---------------- AUTHENTICATION ----------------
  router.post(
    '/auth/login',
    authRateLimit,
    validateBody(LoginSchema),
    asyncHandler(async (req, res) => {
      const result = await authService.login({
        email: req.body.email,
        password: req.body.password,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        requestId: req.requestId,
      });
      res.cookie(REFRESH_COOKIE, result.refreshToken, {
        ...getRefreshCookieOptions(env),
        maxAge: env.JWT_REFRESH_DAYS * 86_400_000,
      });
      res.json({ data: { user: result.user, accessToken: result.accessToken } });
    }),
  );

  router.post(
    '/auth/refresh',
    authRateLimit,
    requireTrustedOrigin(env),
    asyncHandler(async (req, res) => {
      const token = (req.cookies?.[REFRESH_COOKIE] as string | undefined) ?? '';
      const result = await authService.refresh({
        refreshToken: token,
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        requestId: req.requestId,
      });
      res.cookie(REFRESH_COOKIE, result.refreshToken, {
        ...getRefreshCookieOptions(env),
        maxAge: env.JWT_REFRESH_DAYS * 86_400_000,
      });
      res.json({ data: { user: result.user, accessToken: result.accessToken } });
    }),
  );

  router.post(
    '/auth/logout',
    authRateLimit,
    requireTrustedOrigin(env),
    asyncHandler(async (req, res) => {
      const token = req.cookies?.[REFRESH_COOKIE] as string | undefined;
      await authService.logout(token, {
        ipAddress: req.ip,
        userAgent: req.get('user-agent'),
        requestId: req.requestId,
      });
      res.clearCookie(REFRESH_COOKIE, getRefreshCookieOptions(env));
      res.status(204).send();
    }),
  );

  router.get(
    '/auth/me',
    authenticate,
    requireRoles('ops_manager', 'pod_lead', 'viewer'),
    asyncHandler(async (req, res) => {
      const user = await authService.getMe(req.user!.userId);
      res.json({ data: { user } });
    }),
  );

  // ---------------- BOOTSTRAP SNAPSHOT (Authoritative DB Load) ----------------
  router.get(
    '/bootstrap',
    authenticate,
    requireRoles('ops_manager', 'pod_lead', 'viewer'),
    asyncHandler(async (req, res) => {
      const data = await masterService.listBootstrapData(req.user!);
      res.json({ data });
    }),
  );

  // ---------------- EMPLOYEES ----------------
  router.get(
    '/employees',
    authenticate,
    requireRoles('ops_manager', 'pod_lead', 'viewer'),
    asyncHandler(async (req, res) => {
      const data = await masterService.listEmployees(req.user!, {
        podId: req.query.podId as string | undefined,
        status: req.query.status as string | undefined,
        brandId: req.query.brandId as string | undefined,
        processId: req.query.processId as string | undefined,
        q: req.query.q as string | undefined,
      });
      res.json({ data });
    }),
  );

  router.get(
    '/employees/:id',
    authenticate,
    requireRoles('ops_manager', 'pod_lead', 'viewer'),
    asyncHandler(async (req, res) => {
      const data = await masterService.getEmployeeById(req.user!, paramStr(req.params.id));
      res.json({ data });
    }),
  );

  router.post(
    '/employees',
    authenticate,
    requireRoles('ops_manager', 'pod_lead'),
    validateBody(EmployeeUpsertSchema),
    asyncHandler(async (req, res) => {
      const result = await masterService.upsertEmployee(req.user!, req.body, req.requestId);
      res.status(201).json({ data: result });
    }),
  );

  router.patch(
    '/employees/:id',
    authenticate,
    requireRoles('ops_manager', 'pod_lead'),
    validateBody(EmployeeUpsertSchema),
    asyncHandler(async (req, res) => {
      const result = await masterService.upsertEmployee(
        req.user!,
        { ...req.body, id: paramStr(req.params.id) },
        req.requestId,
      );
      res.json({ data: result });
    }),
  );

  router.patch(
    '/employees/:id/status',
    authenticate,
    requireRoles('ops_manager'),
    validateBody(EmployeeStatusPatchSchema),
    asyncHandler(async (req, res) => {
      const result = await masterService.patchEmployeeStatus(
        req.user!,
        paramStr(req.params.id),
        req.body.employmentStatus,
        req.requestId,
      );
      res.json({ data: result });
    }),
  );

  // ---------------- BRANDS ----------------
  router.get(
    '/brands',
    authenticate,
    requireRoles('ops_manager', 'pod_lead', 'viewer'),
    asyncHandler(async (req, res) => {
      const brands = await masterService.listBrands(req.user!);
      res.json({ data: { brands } });
    }),
  );

  router.post(
    '/brands',
    authenticate,
    requireRoles('ops_manager', 'pod_lead'),
    validateBody(BrandUpsertSchema),
    asyncHandler(async (req, res) => {
      const result = await masterService.upsertBrand(req.user!, req.body, req.requestId);
      res.status(201).json({ data: result });
    }),
  );

  router.put(
    '/brands/:id',
    authenticate,
    requireRoles('ops_manager', 'pod_lead'),
    validateBody(BrandUpsertSchema),
    asyncHandler(async (req, res) => {
      const result = await masterService.upsertBrand(
        req.user!,
        { ...req.body, id: paramStr(req.params.id) },
        req.requestId,
      );
      res.json({ data: result });
    }),
  );

  router.patch(
    '/brands/:id/active',
    authenticate,
    requireRoles('ops_manager'),
    validateBody(BrandActivePatchSchema),
    asyncHandler(async (req, res) => {
      const id = paramStr(req.params.id);
      const existing = await organizationRepo.findBrandById(db, id);
      if (!existing) throw new NotFoundError(`Brand ${id} not found`);
      const result = await masterService.upsertBrand(
        req.user!,
        { ...existing, isActive: req.body.isActive },
        req.requestId,
      );
      res.json({ data: result });
    }),
  );

  // ---------------- PROCESSES & PODS ----------------
  router.get(
    '/processes',
    authenticate,
    requireRoles('ops_manager', 'pod_lead', 'viewer'),
    asyncHandler(async (_req, res) => {
      const processes = await organizationRepo.listProcesses(db);
      res.json({ data: { processes } });
    }),
  );

  router.post(
    '/processes',
    authenticate,
    requireRoles('ops_manager'),
    validateBody(ProcessUpsertSchema),
    asyncHandler(async (req, res) => {
      const result = await masterService.upsertProcess(req.user!, req.body, req.requestId);
      res.status(201).json({ data: result });
    }),
  );

  router.put(
    '/processes/:id',
    authenticate,
    requireRoles('ops_manager'),
    validateBody(ProcessUpsertSchema),
    asyncHandler(async (req, res) => {
      const result = await masterService.upsertProcess(
        req.user!,
        { ...req.body, id: paramStr(req.params.id) },
        req.requestId,
      );
      res.json({ data: result });
    }),
  );

  router.get(
    '/pods',
    authenticate,
    requireRoles('ops_manager', 'pod_lead', 'viewer'),
    asyncHandler(async (req, res) => {
      const pods = await masterService.listPods(req.user!);
      res.json({ data: { pods } });
    }),
  );

  router.post(
    '/pods',
    authenticate,
    requireRoles('ops_manager'),
    validateBody(PodUpsertSchema),
    asyncHandler(async (req, res) => {
      const result = await masterService.upsertPod(req.user!, req.body, req.requestId);
      res.status(201).json({ data: result });
    }),
  );

  router.put(
    '/pods/:id',
    authenticate,
    requireRoles('ops_manager'),
    validateBody(PodUpsertSchema),
    asyncHandler(async (req, res) => {
      const result = await masterService.upsertPod(
        req.user!,
        { ...req.body, id: paramStr(req.params.id) },
        req.requestId,
      );
      res.json({ data: result });
    }),
  );

  // ---------------- WORKING RULES, AVAILABILITY & HOLIDAYS ----------------
  router.get(
    '/working-rules',
    authenticate,
    requireRoles('ops_manager', 'pod_lead', 'viewer'),
    asyncHandler(async (req, res) => {
      const rules = await masterService.listWorkingRules(req.user!);
      res.json({ data: { rules } });
    }),
  );

  router.put(
    '/working-rules',
    authenticate,
    requireRoles('ops_manager', 'pod_lead'),
    validateBody(WorkingRuleUpsertSchema),
    asyncHandler(async (req, res) => {
      const result = await masterService.upsertWorkingRule(req.user!, req.body, req.requestId);
      res.json({ data: result });
    }),
  );

  router.delete(
    '/working-rules/:id',
    authenticate,
    requireRoles('ops_manager'),
    asyncHandler(async (req, res) => {
      const result = await masterService.deleteWorkingRule(req.user!, paramStr(req.params.id), req.requestId);
      res.json({ data: result });
    }),
  );

  router.get(
    '/availability',
    authenticate,
    requireRoles('ops_manager', 'pod_lead', 'viewer'),
    asyncHandler(async (req, res) => {
      const overrides = await masterService.listAvailability(req.user!);
      res.json({ data: { overrides } });
    }),
  );

  router.put(
    '/availability',
    authenticate,
    requireRoles('ops_manager', 'pod_lead'),
    validateBody(AvailabilityUpsertSchema),
    asyncHandler(async (req, res) => {
      const result = await masterService.upsertAvailability(req.user!, req.body, req.requestId);
      res.json({ data: result });
    }),
  );

  router.delete(
    '/availability/:id',
    authenticate,
    requireRoles('ops_manager', 'pod_lead'),
    asyncHandler(async (req, res) => {
      const result = await masterService.deleteAvailability(
        req.user!,
        paramStr(req.params.id),
        req.requestId,
      );
      res.json({ data: result });
    }),
  );

  router.get(
    '/holidays',
    authenticate,
    requireRoles('ops_manager', 'pod_lead', 'viewer'),
    asyncHandler(async (_req, res) => {
      const holidays = await rulesRepo.listHolidays(db);
      res.json({ data: { holidays } });
    }),
  );

  router.post(
    '/holidays',
    authenticate,
    requireRoles('ops_manager'),
    validateBody(HolidayCreateSchema),
    asyncHandler(async (req, res) => {
      const result = await masterService.createHoliday(req.user!, req.body, req.requestId);
      res.status(201).json({ data: result });
    }),
  );

  router.delete(
    '/holidays/:id',
    authenticate,
    requireRoles('ops_manager'),
    asyncHandler(async (req, res) => {
      const result = await masterService.deleteHoliday(
        req.user!,
        paramStr(req.params.id),
        req.requestId,
      );
      res.json({ data: result });
    }),
  );

  // ---------------- LEAVES ----------------
  router.get(
    '/leaves',
    authenticate,
    requireRoles('ops_manager', 'pod_lead', 'viewer'),
    asyncHandler(async (req, res) => {
      const leaves = await rosterService.listLeaves(req.user!);
      res.json({ data: { leaves } });
    }),
  );

  router.post(
    '/leaves',
    authenticate,
    requireRoles('ops_manager', 'pod_lead'),
    validateBody(LeaveCreateSchema),
    asyncHandler(async (req, res) => {
      const result = await rosterService.submitLeave(req.user!, req.body, req.requestId);
      res.status(201).json({ data: result });
    }),
  );

  router.post(
    '/leaves/:id/approve',
    authenticate,
    requireRoles('ops_manager', 'pod_lead'),
    validateBody(LeaveApproveSchema),
    asyncHandler(async (req, res) => {
      const result = await rosterService.approveLeave(
        req.user!,
        paramStr(req.params.id),
        req.body,
        req.requestId,
      );
      res.json({ data: result });
    }),
  );

  router.post(
    '/leaves/:id/reject',
    authenticate,
    requireRoles('ops_manager', 'pod_lead'),
    validateBody(LeaveRejectSchema),
    asyncHandler(async (req, res) => {
      const result = await rosterService.rejectLeave(
        req.user!,
        paramStr(req.params.id),
        req.body,
        req.requestId,
      );
      res.json({ data: result });
    }),
  );

  // ---------------- ROSTERS ----------------
  router.get(
    '/rosters',
    authenticate,
    requireRoles('ops_manager', 'pod_lead', 'viewer'),
    asyncHandler(async (req, res) => {
      const month = Number(req.query.month ?? 12);
      const year = Number(req.query.year ?? 2026);
      const scope =
        req.query.scope === 'pod'
          ? 'pod'
          : req.query.scope === 'company'
            ? 'company'
            : req.user!.role === 'ops_manager'
              ? 'company'
              : 'pod';
      const podId =
        (req.query.podId as string | undefined) ??
        (scope === 'pod' && req.user!.role !== 'ops_manager' ? req.user!.podId : null);
      const data = await rosterService.getRosterPeriod(req.user!, { month, year, scope, podId });
      res.json({ data });
    }),
  );

  router.post(
    '/rosters/generate',
    authenticate,
    requireRoles('ops_manager', 'pod_lead'),
    validateBody(RosterGenerateSchema),
    asyncHandler(async (req, res) => {
      const data = await rosterService.generateRoster(req.user!, req.body, req.requestId);
      res.status(201).json({ data });
    }),
  );

  router.post(
    '/rosters/:periodId/publish',
    authenticate,
    requireRoles('ops_manager'),
    validateBody(RosterPublishSchema),
    asyncHandler(async (req, res) => {
      const data = await rosterService.publishRoster(
        req.user!,
        paramStr(req.params.periodId),
        req.body,
        req.requestId,
      );
      res.json({ data });
    }),
  );

  router.patch(
    '/rosters/:periodId/cells',
    authenticate,
    requireRoles('ops_manager', 'pod_lead'),
    validateBody(RosterCellPatchSchema),
    asyncHandler(async (req, res) => {
      const data = await rosterService.updateRosterCell(
        req.user!,
        paramStr(req.params.periodId),
        req.body,
        req.requestId,
      );
      res.json({ data });
    }),
  );

  // ---------------- CONFLICTS ----------------
  router.get(
    '/conflicts',
    authenticate,
    requireRoles('ops_manager', 'pod_lead', 'viewer'),
    asyncHandler(async (req, res) => {
      const periodId = req.query.rosterPeriodId as string | undefined;
      const conflicts = await rosterService.listConflicts(req.user!, periodId);
      res.json({ data: { conflicts } });
    }),
  );

  router.post(
    '/conflicts/:id/resolve',
    authenticate,
    requireRoles('ops_manager', 'pod_lead'),
    validateBody(ConflictResolveSchema),
    asyncHandler(async (req, res) => {
      const data = await rosterService.resolveConflict(
        req.user!,
        paramStr(req.params.id),
        req.body,
        req.requestId,
      );
      res.json({ data });
    }),
  );

  router.post(
    '/conflicts/:id/acknowledge',
    authenticate,
    requireRoles('ops_manager', 'pod_lead'),
    validateBody(ConflictAcknowledgeSchema),
    asyncHandler(async (req, res) => {
      const data = await rosterService.acknowledgeConflict(
        req.user!,
        paramStr(req.params.id),
        req.body.note,
        req.requestId,
      );
      res.json({ data });
    }),
  );

  // ---------------- REPORTS & SETTINGS ----------------
  router.get(
    '/reports/overview',
    authenticate,
    requireRoles('ops_manager', 'pod_lead', 'viewer'),
    asyncHandler(async (req, res) => {
      const month = Number(req.query.month ?? 12);
      const year = Number(req.query.year ?? 2026);
      const data = await rosterService.getReportsOverview(req.user!, { month, year });
      res.json({ data });
    }),
  );

  router.get(
    '/settings',
    authenticate,
    requireRoles('ops_manager', 'pod_lead', 'viewer'),
    asyncHandler(async (req, res) => {
      const settings = await masterService.getSettings(req.user!);
      res.json({ data: { settings } });
    }),
  );

  router.patch(
    '/settings',
    authenticate,
    requireRoles('ops_manager'),
    validateBody(SettingsPatchSchema),
    asyncHandler(async (req, res) => {
      const data = await masterService.updateSettings(req.user!, req.body, req.requestId);
      res.json({ data });
    }),
  );

  return router;
}
