import crypto from 'node:crypto';
import { validateRosterPeriod } from '../../../src/engine';
import type {
  AppSettings,
  Brand,
  BrandProcessRule,
  Employee,
  EmployeeAvailabilityOverride,
  Pod,
  Process,
  PublicHoliday,
} from '../../../src/types/roster';
import type { DbClient, DbPool } from '../db/types';
import { acquirePeriodLock, withTransaction } from '../db/transaction';
import { ForbiddenError, NotFoundError } from '../errors/AppError';
import { assertPodAccess, assertPodReadAccess } from '../middleware/authorize';
import { organizationRepo } from '../repositories/organization.repo';
import { rosterRepo } from '../repositories/roster.repo';
import { rulesRepo } from '../repositories/rules.repo';
import type { AuthenticatedUser } from '../types/auth';

async function acquireActorPeriodLocks(
  client: DbClient,
  actorUser: AuthenticatedUser,
): Promise<string[]> {
  const allPeriods = await rosterRepo.listPeriods(client);
  const targetIds = (
    actorUser.role === 'ops_manager'
      ? allPeriods
      : allPeriods.filter((p) => p.scope === 'pod' && p.podId === actorUser.podId)
  )
    .map((p) => p.id)
    .sort((a, b) => a.localeCompare(b));

  for (const pid of targetIds) {
    await acquirePeriodLock(client, pid);
  }
  return targetIds;
}

async function revalidateAllPeriodsInTx(
  client: DbClient,
  actorUser: AuthenticatedUser,
  preLockedIds?: string[],
): Promise<string[]> {
  const targetIds = preLockedIds ?? (await acquireActorPeriodLocks(client, actorUser));
  if (targetIds.length === 0) return [];

  const fullState = await rosterRepo.loadEngineState(client);
  const periods = targetIds
    .map((id) => fullState.rosterPeriods.find((p) => p.id === id))
    .filter((p): p is NonNullable<typeof p> => Boolean(p));
  const revalidatedIds: string[] = [];

  for (const period of periods) {
    const periodAssignments = fullState.rosterAssignments.filter(
      (a) => a.rosterPeriodId === period.id,
    );
    const res = validateRosterPeriod({
      rosterPeriod: period,
      assignments: periodAssignments,
      state: fullState,
      previousConflicts: fullState.conflicts,
    });
    await rosterRepo.replacePeriodConflicts(client, period.id, res.conflicts);
    const updatedPeriod = await rosterRepo.upsertPeriod(client, {
      ...period,
      status: period.status === 'published' ? 'published' : 'validated',
    });
    const opCells = res.coverageMatrix.filter((c) => c.isOperating);
    const covCount = opCells.filter((c) => c.status === 'covered').length;
    const covPct = opCells.length > 0 ? Math.round((covCount / opCells.length) * 1000) / 10 : 100;
    await rosterRepo.recordRosterVersion(client, {
      rosterPeriodId: period.id,
      versionNumber: updatedPeriod?.version ?? (period.version ?? 0) + 1,
      triggerAction: 'revalidate',
      createdByUserId: actorUser.userId,
      coveragePercent: covPct,
      openCriticalCount: res.conflicts.filter((c) => c.status === 'open' && c.severity === 'critical').length,
      openHighCount: res.conflicts.filter((c) => c.status === 'open' && c.severity === 'high').length,
      assignments: periodAssignments,
      conflicts: res.conflicts,
    });
    revalidatedIds.push(period.id);
  }
  return revalidatedIds;
}

export function createMasterService(db: DbPool) {
  return {
    async listBootstrapData(actor: AuthenticatedUser) {
      const full = await rosterRepo.loadEngineState(db);
      if (actor.role === 'ops_manager') {
        return full;
      }
      if (!actor.podId) {
        throw new ForbiddenError('Restricted role requires an assigned pod');
      }

      const podId = actor.podId;
      const employeesInPod = full.employees.filter((e) => e.podId === podId);
      const empIdSet = new Set(employeesInPod.map((e) => e.id));
      const brandsInPod = full.brands.filter((b) => b.podId === podId);
      const brandIdSet = new Set(brandsInPod.map((b) => b.id));
      const podPeriods = full.rosterPeriods.filter((rp) => rp.scope === 'pod' && rp.podId === podId);
      const periodIdSet = new Set(podPeriods.map((rp) => rp.id));

      return {
        ...full,
        pods: full.pods.filter((p) => p.id === podId),
        employees:
          actor.role === 'viewer'
            ? employeesInPod.map((e) =>
                e.id === actor.employeeId ? e : { ...e, email: '', phone: '', availabilityNotes: '' },
              )
            : employeesInPod,
        brands: brandsInPod,
        employeeBrandAssignments: full.employeeBrandAssignments.filter(
          (ba) => empIdSet.has(ba.employeeId) && brandIdSet.has(ba.brandId),
        ),
        employeeProcessAssignments: full.employeeProcessAssignments.filter(
          (pa) => empIdSet.has(pa.employeeId) && (pa.brandId === null || brandIdSet.has(pa.brandId)),
        ),
        brandProcessRules: full.brandProcessRules.filter((r) => brandIdSet.has(r.brandId)),
        leaves:
          actor.role === 'viewer'
            ? actor.employeeId
              ? full.leaves.filter((l) => l.employeeId === actor.employeeId)
              : []
            : full.leaves.filter((l) => empIdSet.has(l.employeeId)),
        availabilityOverrides:
          actor.role === 'viewer'
            ? actor.employeeId
              ? full.availabilityOverrides.filter((a) => a.employeeId === actor.employeeId)
              : []
            : full.availabilityOverrides.filter((a) => empIdSet.has(a.employeeId)),
        rosterPeriods: podPeriods,
        rosterAssignments: full.rosterAssignments.filter(
          (a) => periodIdSet.has(a.rosterPeriodId) && empIdSet.has(a.employeeId),
        ),
        conflicts: full.conflicts.filter(
          (c) =>
            periodIdSet.has(c.rosterPeriodId) &&
            c.brandId !== null &&
            brandIdSet.has(c.brandId),
        ),
        changeLogs: full.changeLogs.filter(
          (cl) =>
            (!cl.affectedEmployeeId || empIdSet.has(cl.affectedEmployeeId)) &&
            (!cl.affectedBrandId || brandIdSet.has(cl.affectedBrandId)),
        ),
        settings:
          actor.role === 'viewer' ? { ...full.settings, managerEmail: '' } : full.settings,
      };
    },

    async listEmployees(
      actor: AuthenticatedUser,
      filters?: {
        podId?: string;
        status?: string;
        brandId?: string;
        processId?: string;
        q?: string;
      },
    ) {
      if (actor.role !== 'ops_manager') {
        if (!actor.podId) {
          throw new ForbiddenError('Restricted role requires an assigned pod');
        }
        if (filters?.podId && filters.podId !== 'all' && filters.podId !== actor.podId) {
          throw new ForbiddenError('Access denied for employees outside your assigned pod');
        }
      }

      const [employees, brands, brandAssignments, processAssignments] = await Promise.all([
        organizationRepo.listEmployees(db),
        organizationRepo.listBrands(db),
        organizationRepo.listBrandAssignments(db),
        organizationRepo.listProcessAssignments(db),
      ]);

      if (actor.role !== 'ops_manager' && filters?.brandId && filters.brandId !== 'all') {
        const requestedBrand = brands.find((b) => b.id === filters.brandId);
        if (requestedBrand && requestedBrand.podId !== actor.podId) {
          throw new ForbiddenError('Access denied for brands outside your assigned pod');
        }
      }

      const scopedEmployees =
        actor.role === 'ops_manager'
          ? employees
          : employees.filter((e) => e.podId === actor.podId);
      const scopedEmpIds = new Set(scopedEmployees.map((e) => e.id));
      const scopedBrandIds =
        actor.role === 'ops_manager'
          ? new Set(brands.map((b) => b.id))
          : new Set(brands.filter((b) => b.podId === actor.podId).map((b) => b.id));

      const q = filters?.q?.trim().toLowerCase();
      const filtered = scopedEmployees.filter((e) => {
        if (filters?.podId && filters.podId !== 'all' && e.podId !== filters.podId) return false;
        if (filters?.status && filters.status !== 'all' && e.employmentStatus !== filters.status)
          return false;
        if (
          filters?.brandId &&
          filters.brandId !== 'all' &&
          !brandAssignments.some((ba) => ba.employeeId === e.id && ba.brandId === filters.brandId)
        )
          return false;
        if (
          filters?.processId &&
          filters.processId !== 'all' &&
          !processAssignments.some(
            (pa) => pa.employeeId === e.id && pa.processId === filters.processId,
          )
        )
          return false;
        if (q) {
          return (
            e.fullName.toLowerCase().includes(q) ||
            e.employeeCode.toLowerCase().includes(q) ||
            e.email.toLowerCase().includes(q)
          );
        }
        return true;
      });

      const finalEmployees =
        actor.role === 'viewer'
          ? filtered.map((e) =>
              e.id === actor.employeeId ? e : { ...e, email: '', phone: '', availabilityNotes: '' },
            )
          : filtered;

      return {
        employees: finalEmployees,
        brandAssignments: brandAssignments.filter(
          (ba) => scopedEmpIds.has(ba.employeeId) && scopedBrandIds.has(ba.brandId),
        ),
        processAssignments: processAssignments.filter(
          (pa) =>
            scopedEmpIds.has(pa.employeeId) &&
            (pa.brandId === null || scopedBrandIds.has(pa.brandId)),
        ),
      };
    },

    async getEmployeeById(actor: AuthenticatedUser, employeeId: string) {
      const employee = await organizationRepo.findEmployeeById(db, employeeId);
      if (!employee) throw new NotFoundError(`Employee ${employeeId} not found`);
      assertPodReadAccess(actor, employee.podId);

      const [brandAssignments, processAssignments] = await Promise.all([
        organizationRepo.listBrandAssignments(db),
        organizationRepo.listProcessAssignments(db),
      ]);

      return {
        employee:
          actor.role === 'viewer' && employee.id !== actor.employeeId
            ? { ...employee, email: '', phone: '', availabilityNotes: '' }
            : employee,
        brandAssignments: brandAssignments.filter((b) => b.employeeId === employee.id),
        processAssignments: processAssignments.filter((p) => p.employeeId === employee.id),
      };
    },

    async getSettings(actor: AuthenticatedUser) {
      const settings = await rulesRepo.getSettings(db);
      return actor.role === 'viewer' ? { ...settings, managerEmail: '' } : settings;
    },

    async listBrands(actor: AuthenticatedUser) {
      const brands = await organizationRepo.listBrands(db);
      if (actor.role === 'ops_manager') return brands;
      if (!actor.podId) throw new ForbiddenError('Restricted role requires an assigned pod');
      return brands.filter((b) => b.podId === actor.podId);
    },

    async listPods(actor: AuthenticatedUser) {
      const pods = await organizationRepo.listPods(db);
      if (actor.role === 'ops_manager') return pods;
      if (!actor.podId) throw new ForbiddenError('Restricted role requires an assigned pod');
      return pods.filter((p) => p.id === actor.podId);
    },

    async listWorkingRules(actor: AuthenticatedUser) {
      const [rules, brands] = await Promise.all([
        rulesRepo.listRules(db),
        organizationRepo.listBrands(db),
      ]);
      if (actor.role === 'ops_manager') return rules;
      if (!actor.podId) throw new ForbiddenError('Restricted role requires an assigned pod');
      const ownBrandIds = new Set(brands.filter((b) => b.podId === actor.podId).map((b) => b.id));
      return rules.filter((r) => ownBrandIds.has(r.brandId));
    },

    async listAvailability(actor: AuthenticatedUser) {
      const [overrides, employees] = await Promise.all([
        rulesRepo.listAvailability(db),
        organizationRepo.listEmployees(db),
      ]);
      if (actor.role === 'ops_manager') return overrides;
      if (!actor.podId) throw new ForbiddenError('Restricted role requires an assigned pod');
      if (actor.role === 'viewer') {
        if (!actor.employeeId) {
          throw new ForbiddenError('Viewer role cannot list other employees availability');
        }
        return overrides.filter((o) => o.employeeId === actor.employeeId);
      }
      const podEmpIds = new Set(employees.filter((e) => e.podId === actor.podId).map((e) => e.id));
      return overrides.filter((o) => podEmpIds.has(o.employeeId));
    },

    async upsertEmployee(
      actor: AuthenticatedUser,
      payload: Omit<Employee, 'id' | 'createdAt' | 'updatedAt'> & {
        id?: string;
        brandAssignments?: Array<{ brandId: string; roleType: 'dedicated' | 'shared' | 'backup' }>;
        processAssignments?: Array<{ processId: string; brandId: string | null }>;
      },
      requestId?: string,
    ) {
      return withTransaction(db, async (client) => {
        const lockedPeriodIds = await acquireActorPeriodLocks(client, actor);
        const existing = payload.id
          ? await organizationRepo.findEmployeeById(client, payload.id)
          : null;
        if (existing) {
          assertPodAccess(actor, existing.podId);
        }
        // Validate destination pod even when editing an existing employee
        assertPodAccess(actor, payload.podId);

        // Validate referenced brands belong to actor's allowed pod
        const referencedBrandIds = new Set<string>();
        for (const ba of payload.brandAssignments ?? []) {
          referencedBrandIds.add(ba.brandId);
        }
        for (const pa of payload.processAssignments ?? []) {
          if (pa.brandId) referencedBrandIds.add(pa.brandId);
        }
        if (referencedBrandIds.size > 0) {
          const allBrands = await organizationRepo.listBrands(client);
          const brandMap = new Map(allBrands.map((b) => [b.id, b]));
          for (const brandId of referencedBrandIds) {
            const brand = brandMap.get(brandId);
            if (!brand) throw new NotFoundError(`Brand ${brandId} not found`);
            assertPodAccess(actor, brand.podId);
          }
        }

        const empId = payload.id ?? `emp-${crypto.randomUUID().slice(0, 8)}`;
        const saved = await organizationRepo.upsertEmployee(client, {
          ...payload,
          id: empId,
        });

        await organizationRepo.replaceEmployeeAssignments(
          client,
          empId,
          payload.brandAssignments,
          payload.processAssignments,
        );

        const revalidatedPeriods = await revalidateAllPeriodsInTx(client, actor, lockedPeriodIds);
        await rosterRepo.appendChangeLog(client, {
          id: `log-${crypto.randomUUID()}`,
          timestamp: new Date().toISOString(),
          actor: actor.fullName,
          action: existing ? 'Employee Updated' : 'Employee Added',
          details: `${existing ? 'Updated' : 'Created'} employee ${saved.fullName} (${saved.employeeCode}).`,
          affectedEmployeeId: empId,
        });
        await rosterRepo.appendAuditLog(client, {
          id: `aud-${crypto.randomUUID()}`,
          requestId,
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: existing ? 'EMPLOYEE_UPDATED' : 'EMPLOYEE_CREATED',
          entityType: 'employee',
          entityId: empId,
          podId: saved.podId,
          beforeState: existing,
          afterState: saved,
        });

        return { employee: saved, revalidatedPeriods };
      });
    },

    async patchEmployeeStatus(
      actor: AuthenticatedUser,
      employeeId: string,
      employmentStatus: Employee['employmentStatus'],
      requestId?: string,
    ) {
      return withTransaction(db, async (client) => {
        const lockedPeriodIds = await acquireActorPeriodLocks(client, actor);
        const existing = await organizationRepo.findEmployeeById(client, employeeId);
        if (!existing) throw new NotFoundError(`Employee ${employeeId} not found`);
        assertPodAccess(actor, existing.podId);

        const updated = await organizationRepo.updateEmployeeStatus(
          client,
          employeeId,
          employmentStatus,
        );
        const revalidatedPeriods = await revalidateAllPeriodsInTx(client, actor, lockedPeriodIds);
        await rosterRepo.appendChangeLog(client, {
          id: `log-${crypto.randomUUID()}`,
          timestamp: new Date().toISOString(),
          actor: actor.fullName,
          action:
            employmentStatus === 'inactive' ? 'Employee Deactivated' : 'Employee Status Updated',
          details: `Changed ${existing.fullName} status to ${employmentStatus}.`,
          affectedEmployeeId: employeeId,
        });
        await rosterRepo.appendAuditLog(client, {
          id: `aud-${crypto.randomUUID()}`,
          requestId,
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'EMPLOYEE_STATUS_CHANGED',
          entityType: 'employee',
          entityId: employeeId,
          podId: existing.podId,
          beforeState: existing,
          afterState: updated,
        });
        return { employee: updated, revalidatedPeriods };
      });
    },

    async upsertBrand(
      actor: AuthenticatedUser,
      payload: Omit<Brand, 'id' | 'createdAt' | 'updatedAt'> & {
        id?: string;
        employeeAssignments?: Array<{ employeeId: string; roleType: 'dedicated' | 'shared' | 'backup' }>;
        processAssignments?: Array<{ employeeId: string; processId: string }>;
      },
      requestId?: string,
    ) {
      return withTransaction(db, async (client) => {
        const lockedPeriodIds = await acquireActorPeriodLocks(client, actor);
        const existing = payload.id
          ? await organizationRepo.findBrandById(client, payload.id)
          : null;
        if (existing) assertPodAccess(actor, existing.podId);
        // Always enforce destination pod ownership
        assertPodAccess(actor, payload.podId);

        // Validate referenced assigned employees belong to actor's allowed pod
        const referencedEmpIds = new Set<string>();
        for (const ea of payload.employeeAssignments ?? []) {
          referencedEmpIds.add(ea.employeeId);
        }
        for (const pa of payload.processAssignments ?? []) {
          referencedEmpIds.add(pa.employeeId);
        }
        if (referencedEmpIds.size > 0) {
          const allEmployees = await organizationRepo.listEmployees(client);
          const empMap = new Map(allEmployees.map((e) => [e.id, e]));
          for (const empId of referencedEmpIds) {
            const emp = empMap.get(empId);
            if (!emp) throw new NotFoundError(`Employee ${empId} not found`);
            assertPodAccess(actor, emp.podId);
          }
        }

        const brandId = payload.id ?? `brand-${crypto.randomUUID().slice(0, 8)}`;
        const saved = await organizationRepo.upsertBrand(client, { ...payload, id: brandId });
        await organizationRepo.replaceBrandAssignments(
          client,
          brandId,
          payload.employeeAssignments,
          payload.processAssignments,
        );
        const revalidatedPeriods = await revalidateAllPeriodsInTx(client, actor, lockedPeriodIds);
        await rosterRepo.appendAuditLog(client, {
          id: `aud-${crypto.randomUUID()}`,
          requestId,
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: existing ? 'BRAND_UPDATED' : 'BRAND_CREATED',
          entityType: 'brand',
          entityId: brandId,
          podId: saved.podId,
          beforeState: existing,
          afterState: saved,
        });
        return { brand: saved, revalidatedPeriods };
      });
    },

    async upsertProcess(
      actor: AuthenticatedUser,
      payload: Omit<Process, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
      requestId?: string,
    ) {
      return withTransaction(db, async (client) => {
        const lockedPeriodIds = await acquireActorPeriodLocks(client, actor);
        const procId = payload.id ?? `proc-${crypto.randomUUID().slice(0, 8)}`;
        const saved = await organizationRepo.upsertProcess(client, { ...payload, id: procId });
        const revalidatedPeriods = await revalidateAllPeriodsInTx(client, actor, lockedPeriodIds);
        await rosterRepo.appendAuditLog(client, {
          id: `aud-${crypto.randomUUID()}`,
          requestId,
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'PROCESS_UPSERTED',
          entityType: 'process',
          entityId: procId,
          afterState: saved,
        });
        return { process: saved, revalidatedPeriods };
      });
    },

    async upsertPod(
      actor: AuthenticatedUser,
      payload: Omit<Pod, 'id' | 'createdAt' | 'updatedAt'> & {
        id?: string;
        memberEmployeeIds?: string[];
      },
      requestId?: string,
    ) {
      return withTransaction(db, async (client) => {
        const podId = payload.id ?? `pod-${crypto.randomUUID().slice(0, 8)}`;
        const saved = await organizationRepo.upsertPod(client, { ...payload, id: podId });
        if (payload.memberEmployeeIds) {
          const members = new Set(payload.memberEmployeeIds);
          if (saved.leadEmployeeId) members.add(saved.leadEmployeeId);
          await organizationRepo.syncPodMembers(client, podId, Array.from(members));
        }
        await rosterRepo.appendAuditLog(client, {
          id: `aud-${crypto.randomUUID()}`,
          requestId,
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'POD_UPSERTED',
          entityType: 'pod',
          entityId: podId,
          podId,
          afterState: saved,
        });
        return { pod: saved };
      });
    },

    async upsertWorkingRule(
      actor: AuthenticatedUser,
      payload: Omit<BrandProcessRule, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
      requestId?: string,
    ) {
      return withTransaction(db, async (client) => {
        const lockedPeriodIds = await acquireActorPeriodLocks(client, actor);
        const brand = await organizationRepo.findBrandById(client, payload.brandId);
        if (!brand) throw new NotFoundError(`Brand ${payload.brandId} not found`);
        assertPodAccess(actor, brand.podId);

        const ruleId = payload.id ?? `bpr-${payload.brandId}-${payload.processId}`;
        const saved = await rulesRepo.upsertRule(client, { ...payload, id: ruleId });
        const revalidatedPeriods = await revalidateAllPeriodsInTx(client, actor, lockedPeriodIds);
        await rosterRepo.appendAuditLog(client, {
          id: `aud-${crypto.randomUUID()}`,
          requestId,
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'WORKING_RULE_UPSERTED',
          entityType: 'brand_process_rule',
          entityId: saved.id,
          podId: brand.podId,
          afterState: saved,
        });
        return { rule: saved, revalidatedPeriods };
      });
    },

    async deleteWorkingRule(actor: AuthenticatedUser, id: string, requestId?: string) {
      return withTransaction(db, async (client) => {
        const lockedPeriodIds = await acquireActorPeriodLocks(client, actor);
        const deleted = await rulesRepo.deleteRule(client, id);
        if (!deleted) throw new NotFoundError(`Working rule ${id} not found`);
        const revalidatedPeriods = await revalidateAllPeriodsInTx(client, actor, lockedPeriodIds);
        await rosterRepo.appendAuditLog(client, {
          id: `aud-${crypto.randomUUID()}`,
          requestId,
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'WORKING_RULE_DELETED',
          entityType: 'brand_process_rule',
          entityId: id,
        });
        return { deletedId: id, revalidatedPeriods };
      });
    },

    async upsertAvailability(
      actor: AuthenticatedUser,
      payload: Omit<EmployeeAvailabilityOverride, 'id' | 'createdAt'>,
      requestId?: string,
    ) {
      return withTransaction(db, async (client) => {
        const lockedPeriodIds = await acquireActorPeriodLocks(client, actor);
        const emp = await organizationRepo.findEmployeeById(client, payload.employeeId);
        if (!emp) throw new NotFoundError(`Employee ${payload.employeeId} not found`);
        assertPodAccess(actor, emp.podId);

        const saved = await rulesRepo.upsertAvailability(client, {
          ...payload,
          id: `av-${payload.employeeId}-${payload.date}`,
        });
        const revalidatedPeriods = await revalidateAllPeriodsInTx(client, actor, lockedPeriodIds);
        await rosterRepo.appendAuditLog(client, {
          id: `aud-${crypto.randomUUID()}`,
          requestId,
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'AVAILABILITY_UPSERTED',
          entityType: 'employee_availability',
          entityId: saved.id,
          podId: emp.podId,
          afterState: saved,
        });
        return { override: saved, revalidatedPeriods };
      });
    },

    async deleteAvailability(actor: AuthenticatedUser, id: string, requestId?: string) {
      return withTransaction(db, async (client) => {
        const lockedPeriodIds = await acquireActorPeriodLocks(client, actor);
        const existing = await rulesRepo.findAvailabilityById(client, id);
        if (!existing) throw new NotFoundError(`Availability override ${id} not found`);
        const emp = await organizationRepo.findEmployeeById(client, existing.employeeId);
        if (!emp) throw new NotFoundError(`Employee ${existing.employeeId} not found`);
        assertPodAccess(actor, emp.podId);

        const deleted = await rulesRepo.deleteAvailability(client, id);
        if (!deleted) throw new NotFoundError(`Availability override ${id} not found`);
        const revalidatedPeriods = await revalidateAllPeriodsInTx(client, actor, lockedPeriodIds);
        await rosterRepo.appendAuditLog(client, {
          id: `aud-${crypto.randomUUID()}`,
          requestId,
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'AVAILABILITY_DELETED',
          entityType: 'employee_availability',
          entityId: id,
          podId: emp.podId,
          beforeState: existing,
        });
        return { deletedId: id, revalidatedPeriods };
      });
    },

    async createHoliday(
      actor: AuthenticatedUser,
      payload: Omit<PublicHoliday, 'id' | 'createdAt'>,
      requestId?: string,
    ) {
      return withTransaction(db, async (client) => {
        const lockedPeriodIds = await acquireActorPeriodLocks(client, actor);
        const saved = await rulesRepo.createHoliday(client, {
          ...payload,
          id: `hol-${payload.date}`,
        });
        const revalidatedPeriods = await revalidateAllPeriodsInTx(client, actor, lockedPeriodIds);
        await rosterRepo.appendAuditLog(client, {
          id: `aud-${crypto.randomUUID()}`,
          requestId,
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'HOLIDAY_CREATED',
          entityType: 'public_holiday',
          entityId: saved.id,
          afterState: saved,
        });
        return { holiday: saved, revalidatedPeriods };
      });
    },

    async deleteHoliday(actor: AuthenticatedUser, id: string, requestId?: string) {
      return withTransaction(db, async (client) => {
        const lockedPeriodIds = await acquireActorPeriodLocks(client, actor);
        const deleted = await rulesRepo.deleteHoliday(client, id);
        if (!deleted) throw new NotFoundError(`Holiday ${id} not found`);
        const revalidatedPeriods = await revalidateAllPeriodsInTx(client, actor, lockedPeriodIds);
        await rosterRepo.appendAuditLog(client, {
          id: `aud-${crypto.randomUUID()}`,
          requestId,
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'HOLIDAY_DELETED',
          entityType: 'public_holiday',
          entityId: id,
        });
        return { deletedId: id, revalidatedPeriods };
      });
    },

    async updateSettings(actor: AuthenticatedUser, patch: Partial<AppSettings>, requestId?: string) {
      return withTransaction(db, async (client) => {
        const lockedPeriodIds = await acquireActorPeriodLocks(client, actor);
        const saved = await rulesRepo.updateSettings(client, patch);
        const revalidatedPeriods = await revalidateAllPeriodsInTx(client, actor, lockedPeriodIds);
        await rosterRepo.appendAuditLog(client, {
          id: `aud-${crypto.randomUUID()}`,
          requestId,
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'SETTINGS_UPDATED',
          entityType: 'app_settings',
          entityId: 'default',
          afterState: saved,
        });
        return { settings: saved, revalidatedPeriods };
      });
    },
  };
}
