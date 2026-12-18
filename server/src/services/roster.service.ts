import crypto from 'node:crypto';
import {
  approveLeaveAndRevalidate,
  generateMonthlyRoster,
  resolveConflictWithReplacement,
  validateRosterPeriod,
} from '../../../src/engine';
import type { BrandProcessAllocation, DayAssignmentStatus, LeaveRequest } from '../../../src/types/roster';
import type { AppEnv } from '../config/env';
import type { DbPool } from '../db/types';
import { acquirePeriodLock, withTransaction } from '../db/transaction';
import { ConflictError, ForbiddenError, NotFoundError, UnprocessableError } from '../errors/AppError';
import {
  assertPodAccess,
  assertScopeReadAccess,
  assertScopeWriteAccess,
} from '../middleware/authorize';
import { organizationRepo } from '../repositories/organization.repo';
import { rosterRepo } from '../repositories/roster.repo';
import { rulesRepo } from '../repositories/rules.repo';
import type { AuthenticatedUser } from '../types/auth';

export function createRosterService(db: DbPool, env: AppEnv) {
  return {
    async listLeaves(actor: AuthenticatedUser) {
      const [leaves, employees] = await Promise.all([
        rulesRepo.listLeaves(db),
        organizationRepo.listEmployees(db),
      ]);
      if (actor.role === 'ops_manager') return leaves;
      if (!actor.podId) throw new ForbiddenError('Restricted role requires an assigned pod');
      if (actor.role === 'viewer') {
        if (!actor.employeeId) {
          throw new ForbiddenError('Viewer role cannot read peer leave records');
        }
        return leaves.filter((l) => l.employeeId === actor.employeeId);
      }
      const podEmpIds = new Set(employees.filter((e) => e.podId === actor.podId).map((e) => e.id));
      return leaves.filter((l) => podEmpIds.has(l.employeeId));
    },

    async listConflicts(actor: AuthenticatedUser, periodId?: string) {
      if (actor.role === 'ops_manager') {
        return periodId
          ? rosterRepo.listConflictsByPeriod(db, periodId)
          : rosterRepo.listAllConflicts(db);
      }
      if (!actor.podId) throw new ForbiddenError('Restricted role requires an assigned pod');

      const [periods, brands] = await Promise.all([
        rosterRepo.listPeriods(db),
        organizationRepo.listBrands(db),
      ]);
      const ownBrandIds = new Set(brands.filter((b) => b.podId === actor.podId).map((b) => b.id));

      if (periodId) {
        const period = periods.find((p) => p.id === periodId);
        if (!period) throw new NotFoundError(`Roster period ${periodId} not found`);
        assertScopeReadAccess(actor, period.scope, period.podId);
        const conflicts = await rosterRepo.listConflictsByPeriod(db, periodId);
        return conflicts.filter((c) => c.brandId !== null && ownBrandIds.has(c.brandId));
      }

      const ownPeriodIds = new Set(
        periods.filter((p) => p.scope === 'pod' && p.podId === actor.podId).map((p) => p.id),
      );
      const all = await rosterRepo.listAllConflicts(db);
      return all.filter(
        (c) =>
          ownPeriodIds.has(c.rosterPeriodId) && c.brandId !== null && ownBrandIds.has(c.brandId),
      );
    },

    async getRosterPeriod(
      actor: AuthenticatedUser,
      params: { month: number; year: number; scope: 'company' | 'pod'; podId?: string | null },
    ) {
      assertScopeReadAccess(actor, params.scope, params.podId ?? null);

      const periods = await rosterRepo.listPeriods(db);
      const period =
        periods.find(
          (rp) =>
            rp.month === params.month &&
            rp.year === params.year &&
            rp.scope === params.scope &&
            (params.scope === 'company' || rp.podId === (params.podId ?? null)),
        ) ??
        (actor.role === 'ops_manager'
          ? periods.find(
              (rp) => rp.month === params.month && rp.year === params.year && rp.scope === 'company',
            ) ?? null
          : null);

      if (!period) {
        return { period: null, assignments: [], conflicts: [], coverageMatrix: [] };
      }

      const fullState = await rosterRepo.loadEngineState(db);
      const assignments = fullState.rosterAssignments.filter((a) => a.rosterPeriodId === period.id);
      const validation = validateRosterPeriod({
        rosterPeriod: period,
        assignments,
        state: fullState,
        previousConflicts: fullState.conflicts,
      });

      if (actor.role === 'ops_manager') {
        return {
          period,
          assignments,
          conflicts: fullState.conflicts.filter((c) => c.rosterPeriodId === period.id),
          coverageMatrix: validation.coverageMatrix,
        };
      }

      const empIdSet = new Set(
        fullState.employees.filter((e) => e.podId === actor.podId).map((e) => e.id),
      );
      const brandIdSet = new Set(
        fullState.brands.filter((b) => b.podId === actor.podId).map((b) => b.id),
      );
      return {
        period,
        assignments: assignments.filter((a) => empIdSet.has(a.employeeId)),
        conflicts: fullState.conflicts.filter(
          (c) =>
            c.rosterPeriodId === period.id && c.brandId !== null && brandIdSet.has(c.brandId),
        ),
        coverageMatrix: validation.coverageMatrix.filter((m) => brandIdSet.has(m.brandId)),
      };
    },

    async generateRoster(
      actor: AuthenticatedUser,
      params: { month: number; year: number; scope: 'company' | 'pod'; podId: string | null },
      requestId?: string,
    ) {
      assertScopeWriteAccess(actor, params.scope, params.podId);

      return withTransaction(db, async (client) => {
        const lockKey = `rp-${params.year}-${String(params.month).padStart(2, '0')}-${
          params.scope === 'pod' && params.podId ? params.podId : 'company'
        }`;
        await acquirePeriodLock(client, lockKey);

        const state = await rosterRepo.loadEngineState(client);
        const summary = generateMonthlyRoster({
          month: params.month,
          year: params.year,
          scope: params.scope,
          podId: params.podId,
          state,
        });

        const savedPeriod = await rosterRepo.upsertPeriod(client, summary.rosterPeriod);
        await rosterRepo.replacePeriodAssignments(client, summary.rosterPeriod.id, summary.assignments);
        await rosterRepo.replacePeriodConflicts(client, summary.rosterPeriod.id, summary.conflicts);

        await rosterRepo.recordRosterVersion(client, {
          rosterPeriodId: summary.rosterPeriod.id,
          versionNumber: savedPeriod?.version ?? 1,
          triggerAction: 'generate',
          createdByUserId: actor.userId,
          coveragePercent: summary.stats.coveragePercent,
          openCriticalCount: summary.stats.criticalConflicts,
          openHighCount: summary.stats.highConflicts,
          assignments: summary.assignments,
          conflicts: summary.conflicts,
        });

        await rosterRepo.appendChangeLog(client, {
          id: `log-${crypto.randomUUID()}`,
          timestamp: new Date().toISOString(),
          actor: actor.fullName,
          action: 'Roster Generated',
          details: `Generated ${summary.rosterPeriod.id}: ${summary.stats.coveragePercent}% coverage (${summary.stats.coveredSlots}/${summary.stats.totalOperatingSlots}), ${summary.stats.criticalConflicts} critical, ${summary.stats.highConflicts} high conflicts.`,
        });
        await rosterRepo.appendAuditLog(client, {
          id: `aud-${crypto.randomUUID()}`,
          requestId,
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'ROSTER_GENERATED',
          entityType: 'roster_period',
          entityId: summary.rosterPeriod.id,
          podId: params.podId,
          afterState: summary.stats,
        });

        return {
          period: savedPeriod ?? summary.rosterPeriod,
          assignments: summary.assignments,
          conflicts: summary.conflicts,
          coverageMatrix: summary.coverageMatrix,
          stats: summary.stats,
        };
      });
    },

    async publishRoster(
      actor: AuthenticatedUser,
      periodId: string,
      opts: { expectedVersion?: number; allowOpenConflicts?: boolean },
      requestId?: string,
    ) {
      return withTransaction(db, async (client) => {
        await acquirePeriodLock(client, periodId);
        const period = await rosterRepo.findPeriodForUpdate(client, periodId);
        if (!period) throw new NotFoundError(`Roster period ${periodId} not found`);
        if (opts.expectedVersion !== undefined && period.version !== opts.expectedVersion) {
          throw new ConflictError('Roster period was modified concurrently; refresh and retry');
        }

        const conflicts = await rosterRepo.listConflictsByPeriod(client, periodId);
        const openCritical = conflicts.filter((c) => c.status === 'open' && c.severity === 'critical');
        if (openCritical.length > 0 && !opts.allowOpenConflicts && !env.ALLOW_PUBLISH_WITH_OPEN_CONFLICTS) {
          throw new UnprocessableError(
            `Cannot publish roster while ${openCritical.length} open critical conflict(s) remain`,
          );
        }

        const published = await rosterRepo.upsertPeriod(
          client,
          {
            ...period,
            status: 'published',
            publishedAt: new Date().toISOString(),
          },
          opts.expectedVersion,
        );
        if (!published) throw new ConflictError('Concurrent update prevented publishing');

        await rosterRepo.appendChangeLog(client, {
          id: `log-${crypto.randomUUID()}`,
          timestamp: new Date().toISOString(),
          actor: actor.fullName,
          action: 'Roster Published',
          details: `Published roster period ${periodId}.`,
        });
        await rosterRepo.appendAuditLog(client, {
          id: `aud-${crypto.randomUUID()}`,
          requestId,
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'ROSTER_PUBLISHED',
          entityType: 'roster_period',
          entityId: periodId,
          podId: period.podId,
        });

        return { period: published };
      });
    },

    async updateRosterCell(
      actor: AuthenticatedUser,
      periodId: string,
      payload: {
        employeeId: string;
        date: string;
        status: DayAssignmentStatus;
        allocations: BrandProcessAllocation[];
        overrideReason: string;
        expectedPeriodVersion?: number;
      },
      requestId?: string,
    ) {
      return withTransaction(db, async (client) => {
        await acquirePeriodLock(client, periodId);
        const period = await rosterRepo.findPeriodForUpdate(client, periodId);
        if (!period) throw new NotFoundError(`Roster period ${periodId} not found`);
        assertScopeWriteAccess(actor, period.scope, period.podId);

        if (
          payload.expectedPeriodVersion !== undefined &&
          period.version !== payload.expectedPeriodVersion
        ) {
          throw new ConflictError(
            `Stale roster version (${payload.expectedPeriodVersion} != ${period.version}); please reload`,
          );
        }

        const emp = await organizationRepo.findEmployeeById(client, payload.employeeId);
        if (!emp) throw new NotFoundError(`Employee ${payload.employeeId} not found`);
        assertPodAccess(actor, emp.podId);

        if (payload.status === 'working' && payload.allocations.length > 0) {
          const allBrands = await organizationRepo.listBrands(client);
          const brandMap = new Map(allBrands.map((b) => [b.id, b]));
          for (const alloc of payload.allocations) {
            const brand = brandMap.get(alloc.brandId);
            if (!brand) throw new NotFoundError(`Brand ${alloc.brandId} not found`);
            assertPodAccess(actor, brand.podId);
          }
        }

        const nowIso = new Date().toISOString();
        const savedAssignment = await rosterRepo.upsertSingleAssignment(client, {
          id: `ra-${periodId}-${payload.employeeId}-${payload.date}`,
          rosterPeriodId: periodId,
          date: payload.date,
          employeeId: payload.employeeId,
          status: payload.status,
          allocations: payload.status === 'working' ? payload.allocations : [],
          isManualOverride: true,
          overrideReason: payload.overrideReason,
          updatedAt: nowIso,
        });

        const state = await rosterRepo.loadEngineState(client);
        const periodAssignments = state.rosterAssignments.filter((a) => a.rosterPeriodId === periodId);
        const validation = validateRosterPeriod({
          rosterPeriod: period,
          assignments: periodAssignments,
          state,
          previousConflicts: state.conflicts,
        });

        await rosterRepo.replacePeriodConflicts(client, periodId, validation.conflicts);
        const updatedPeriod = await rosterRepo.upsertPeriod(client, period, period.version);
        if (!updatedPeriod) throw new ConflictError('Concurrent roster edit conflict');

        const opCells = validation.coverageMatrix.filter((c) => c.isOperating);
        const covCount = opCells.filter((c) => c.status === 'covered').length;
        const covPct = opCells.length > 0 ? Math.round((covCount / opCells.length) * 1000) / 10 : 100;

        await rosterRepo.recordRosterVersion(client, {
          rosterPeriodId: periodId,
          versionNumber: updatedPeriod.version,
          triggerAction: 'manual_edit',
          createdByUserId: actor.userId,
          coveragePercent: covPct,
          openCriticalCount: validation.conflicts.filter((c) => c.status === 'open' && c.severity === 'critical').length,
          openHighCount: validation.conflicts.filter((c) => c.status === 'open' && c.severity === 'high').length,
          assignments: periodAssignments,
          conflicts: validation.conflicts,
        });

        await rosterRepo.appendChangeLog(client, {
          id: `log-${crypto.randomUUID()}`,
          timestamp: nowIso,
          actor: actor.fullName,
          action: 'Manual Roster Edit & Revalidation',
          details: `Updated ${emp.fullName} on ${payload.date} to ${payload.status.toUpperCase()}. Reason: ${payload.overrideReason}.`,
          affectedDate: payload.date,
          affectedEmployeeId: emp.id,
        });
        await rosterRepo.appendAuditLog(client, {
          id: `aud-${crypto.randomUUID()}`,
          requestId,
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'ROSTER_CELL_UPDATED',
          entityType: 'roster_assignment',
          entityId: savedAssignment.id,
          podId: emp.podId,
          afterState: savedAssignment,
        });

        return {
          period: updatedPeriod,
          assignment: savedAssignment,
          conflicts: validation.conflicts,
          coverageMatrix: validation.coverageMatrix,
        };
      });
    },

    async submitLeave(
      actor: AuthenticatedUser,
      payload: Omit<LeaveRequest, 'id' | 'status' | 'approvedBy' | 'createdAt' | 'updatedAt'>,
      requestId?: string,
    ) {
      return withTransaction(db, async (client) => {
        const emp = await organizationRepo.findEmployeeById(client, payload.employeeId);
        if (!emp) throw new NotFoundError(`Employee ${payload.employeeId} not found`);
        assertPodAccess(actor, emp.podId);

        const created = await rulesRepo.createLeave(client, {
          ...payload,
          id: `lv-${crypto.randomUUID().slice(0, 8)}`,
          status: 'pending',
          approvedBy: null,
        });
        await rosterRepo.appendChangeLog(client, {
          id: `log-${crypto.randomUUID()}`,
          timestamp: new Date().toISOString(),
          actor: actor.fullName,
          action: 'Leave Request Submitted',
          details: `Submitted ${payload.leaveType} leave for ${emp.fullName} (${payload.startDate} to ${payload.endDate}).`,
          affectedDate: payload.startDate,
          affectedEmployeeId: emp.id,
        });
        await rosterRepo.appendAuditLog(client, {
          id: `aud-${crypto.randomUUID()}`,
          requestId,
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'LEAVE_SUBMITTED',
          entityType: 'leave',
          entityId: created.id,
          podId: emp.podId,
          afterState: created,
        });
        return { leave: created };
      });
    },

    async approveLeave(
      actor: AuthenticatedUser,
      leaveId: string,
      opts: { rosterPeriodId?: string | null; expectedVersion?: number },
      requestId?: string,
    ) {
      return withTransaction(db, async (client) => {
        // Canonical lock order: acquire period advisory lock before row-level FOR UPDATE locks
        const candidatePeriods = await rosterRepo.listPeriods(client);
        let lockTarget;
        if (opts.rosterPeriodId) {
          lockTarget = candidatePeriods.find((rp) => rp.id === opts.rosterPeriodId);
          if (!lockTarget) {
            throw new NotFoundError(`Roster period ${opts.rosterPeriodId} not found`);
          }
          assertScopeWriteAccess(actor, lockTarget.scope, lockTarget.podId);
        } else if (actor.role === 'ops_manager') {
          lockTarget = candidatePeriods[candidatePeriods.length - 1];
        } else {
          const ownPeriods = candidatePeriods.filter(
            (rp) => rp.scope === 'pod' && rp.podId === actor.podId,
          );
          lockTarget = ownPeriods[ownPeriods.length - 1];
        }

        if (lockTarget) {
          await acquirePeriodLock(client, lockTarget.id);
        }

        const leave = await rulesRepo.findLeaveForUpdate(client, leaveId);
        if (!leave) throw new NotFoundError(`Leave request ${leaveId} not found`);
        if (opts.expectedVersion !== undefined && leave.version !== opts.expectedVersion) {
          throw new ConflictError('Leave request was already modified');
        }

        const emp = await organizationRepo.findEmployeeById(client, leave.employeeId);
        if (!emp) throw new NotFoundError(`Employee ${leave.employeeId} not found`);
        assertPodAccess(actor, emp.podId);

        const state = await rosterRepo.loadEngineState(client);
        const targetPeriod = lockTarget
          ? state.rosterPeriods.find((rp) => rp.id === lockTarget.id)
          : undefined;

        const impact = approveLeaveAndRevalidate({
          leaveId,
          approvedBy: actor.fullName,
          rosterPeriodId: targetPeriod?.id ?? null,
          state,
        });

        const updatedLeave = await rulesRepo.updateLeaveStatus(
          client,
          leaveId,
          'approved',
          actor.fullName,
          opts.expectedVersion,
        );
        if (!updatedLeave) throw new ConflictError('Concurrent leave update conflict');

        if (targetPeriod) {
          for (const a of impact.updatedState.rosterAssignments) {
            if (
              a.rosterPeriodId === targetPeriod.id &&
              a.employeeId === leave.employeeId &&
              impact.impactedDates.includes(a.date)
            ) {
              await rosterRepo.upsertSingleAssignment(client, a);
            }
          }
          const periodConflicts = impact.allPeriodConflicts.filter(
            (c) => c.rosterPeriodId === targetPeriod.id,
          );
          await rosterRepo.replacePeriodConflicts(client, targetPeriod.id, periodConflicts);

          const periodRow = await rosterRepo.findPeriodForUpdate(client, targetPeriod.id);
          if (periodRow) {
            const bumped = await rosterRepo.upsertPeriod(client, periodRow, periodRow.version);
            const periodAssignments = impact.updatedState.rosterAssignments.filter(
              (a) => a.rosterPeriodId === targetPeriod.id,
            );
            const val = validateRosterPeriod({
              rosterPeriod: targetPeriod,
              assignments: periodAssignments,
              state: impact.updatedState,
              previousConflicts: periodConflicts,
            });
            const opCells = val.coverageMatrix.filter((c) => c.isOperating);
            const covPct =
              opCells.length > 0
                ? Math.round((opCells.filter((c) => c.status === 'covered').length / opCells.length) * 1000) /
                  10
                : 100;
            await rosterRepo.recordRosterVersion(client, {
              rosterPeriodId: targetPeriod.id,
              versionNumber: bumped?.version ?? periodRow.version + 1,
              triggerAction: 'leave_approval',
              createdByUserId: actor.userId,
              coveragePercent: covPct,
              openCriticalCount: periodConflicts.filter(
                (c) => c.status === 'open' && c.severity === 'critical',
              ).length,
              openHighCount: periodConflicts.filter(
                (c) => c.status === 'open' && c.severity === 'high',
              ).length,
              assignments: periodAssignments,
              conflicts: periodConflicts,
            });
          }
        }

        await rosterRepo.appendChangeLog(client, {
          id: `log-${crypto.randomUUID()}`,
          timestamp: new Date().toISOString(),
          actor: actor.fullName,
          action: 'Leave Approved & Roster Revalidated',
          details: impact.summary,
          affectedDate: leave.startDate,
          affectedEmployeeId: leave.employeeId,
        });
        await rosterRepo.appendAuditLog(client, {
          id: `aud-${crypto.randomUUID()}`,
          requestId,
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'LEAVE_APPROVED',
          entityType: 'leave',
          entityId: leaveId,
          podId: emp.podId,
          beforeState: leave,
          afterState: { leave: updatedLeave, impactedDates: impact.impactedDates },
        });

        return {
          leave: updatedLeave,
          impactedDates: impact.impactedDates,
          droppedAllocations: impact.droppedAllocations,
          newConflicts: impact.newConflicts,
          conflicts: impact.allPeriodConflicts,
          summary: impact.summary,
        };
      });
    },

    async rejectLeave(
      actor: AuthenticatedUser,
      leaveId: string,
      opts: { expectedVersion?: number },
      requestId?: string,
    ) {
      return withTransaction(db, async (client) => {
        const leave = await rulesRepo.findLeaveForUpdate(client, leaveId);
        if (!leave) throw new NotFoundError(`Leave request ${leaveId} not found`);
        const emp = await organizationRepo.findEmployeeById(client, leave.employeeId);
        if (!emp) throw new NotFoundError(`Employee ${leave.employeeId} not found`);
        assertPodAccess(actor, emp.podId);

        const updated = await rulesRepo.updateLeaveStatus(
          client,
          leaveId,
          'rejected',
          actor.fullName,
          opts.expectedVersion,
        );
        if (!updated) throw new ConflictError('Leave request was modified concurrently');

        await rosterRepo.appendAuditLog(client, {
          id: `aud-${crypto.randomUUID()}`,
          requestId,
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'LEAVE_REJECTED',
          entityType: 'leave',
          entityId: leaveId,
          podId: emp.podId,
          beforeState: leave,
          afterState: updated,
        });
        return { leave: updated };
      });
    },

    async resolveConflict(
      actor: AuthenticatedUser,
      conflictId: string,
      payload: {
        replacementEmployeeId: string;
        coverAllBrandProcesses: boolean;
        expectedPeriodVersion?: number;
      },
      requestId?: string,
    ) {
      return withTransaction(db, async (client) => {
        const conflict = await rosterRepo.findConflictById(client, conflictId);
        if (!conflict) throw new NotFoundError(`Conflict ${conflictId} not found`);

        await acquirePeriodLock(client, conflict.rosterPeriodId);
        const period = await rosterRepo.findPeriodForUpdate(client, conflict.rosterPeriodId);
        if (!period) throw new NotFoundError(`Roster period ${conflict.rosterPeriodId} not found`);
        assertScopeWriteAccess(actor, period.scope, period.podId);

        if (
          payload.expectedPeriodVersion !== undefined &&
          period.version !== payload.expectedPeriodVersion
        ) {
          throw new ConflictError(
            `Roster version mismatch (${payload.expectedPeriodVersion} != ${period.version}); refresh and retry`,
          );
        }

        if (actor.role !== 'ops_manager') {
          if (!conflict.brandId) {
            throw new ForbiddenError('Pod Leads cannot resolve unbranded or company-level conflicts');
          }
          const brand = await organizationRepo.findBrandById(client, conflict.brandId);
          if (!brand) throw new NotFoundError(`Brand ${conflict.brandId} not found`);
          assertPodAccess(actor, brand.podId);
          if (conflict.employeeId) {
            const affectedEmp = await organizationRepo.findEmployeeById(client, conflict.employeeId);
            if (affectedEmp) assertPodAccess(actor, affectedEmp.podId);
          }
        }

        const replacementEmp = await organizationRepo.findEmployeeById(
          client,
          payload.replacementEmployeeId,
        );
        if (!replacementEmp) {
          throw new NotFoundError(`Replacement employee ${payload.replacementEmployeeId} not found`);
        }
        assertPodAccess(actor, replacementEmp.podId);

        const state = await rosterRepo.loadEngineState(client);
        const nextState = resolveConflictWithReplacement({
          conflictId,
          replacementEmployeeId: payload.replacementEmployeeId,
          coverAllProcessesForBrandOnDate: payload.coverAllBrandProcesses,
          actor: actor.fullName,
          state,
        });

        const updatedAssignment = nextState.rosterAssignments.find(
          (a) =>
            a.rosterPeriodId === conflict.rosterPeriodId &&
            a.employeeId === payload.replacementEmployeeId &&
            a.date === conflict.date,
        );
        if (updatedAssignment) {
          await rosterRepo.upsertSingleAssignment(client, updatedAssignment);
        }

        const periodConflicts = nextState.conflicts.filter(
          (c) => c.rosterPeriodId === conflict.rosterPeriodId,
        );
        await rosterRepo.replacePeriodConflicts(client, conflict.rosterPeriodId, periodConflicts);
        const bumpedPeriod = await rosterRepo.upsertPeriod(client, period, period.version);
        if (!bumpedPeriod) {
          throw new ConflictError('Concurrent roster conflict resolution collision');
        }

        const periodAssignments = nextState.rosterAssignments.filter(
          (a) => a.rosterPeriodId === conflict.rosterPeriodId,
        );
        const val = validateRosterPeriod({
          rosterPeriod: bumpedPeriod,
          assignments: periodAssignments,
          state: nextState,
          previousConflicts: periodConflicts,
        });
        const opCells = val.coverageMatrix.filter((c) => c.isOperating);
        const covPct =
          opCells.length > 0
            ? Math.round(
                (opCells.filter((c) => c.status === 'covered').length / opCells.length) * 1000,
              ) / 10
            : 100;
        await rosterRepo.recordRosterVersion(client, {
          rosterPeriodId: conflict.rosterPeriodId,
          versionNumber: bumpedPeriod.version,
          triggerAction: 'conflict_resolution',
          createdByUserId: actor.userId,
          coveragePercent: covPct,
          openCriticalCount: periodConflicts.filter(
            (c) => c.status === 'open' && c.severity === 'critical',
          ).length,
          openHighCount: periodConflicts.filter(
            (c) => c.status === 'open' && c.severity === 'high',
          ).length,
          assignments: periodAssignments,
          conflicts: periodConflicts,
        });

        await rosterRepo.appendChangeLog(client, {
          id: `log-${crypto.randomUUID()}`,
          timestamp: new Date().toISOString(),
          actor: actor.fullName,
          action: 'Conflict Resolved via Backup Assignment',
          details: nextState.changeLogs[0]?.details ?? `Resolved conflict ${conflictId}`,
          affectedDate: conflict.date,
          affectedEmployeeId: payload.replacementEmployeeId,
          affectedBrandId: conflict.brandId ?? undefined,
        });
        await rosterRepo.appendAuditLog(client, {
          id: `aud-${crypto.randomUUID()}`,
          requestId,
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'CONFLICT_RESOLVED',
          entityType: 'scheduling_conflict',
          entityId: conflictId,
          podId: period.podId ?? replacementEmp.podId,
          afterState: { replacementEmployeeId: payload.replacementEmployeeId, date: conflict.date },
        });

        return {
          period: bumpedPeriod,
          assignment: updatedAssignment,
          conflicts: periodConflicts,
        };
      });
    },

    async acknowledgeConflict(
      actor: AuthenticatedUser,
      conflictId: string,
      note: string,
      requestId?: string,
    ) {
      return withTransaction(db, async (client) => {
        const existing = await rosterRepo.findConflictById(client, conflictId);
        if (!existing) throw new NotFoundError(`Conflict ${conflictId} not found`);
        const period = await rosterRepo.findPeriodForUpdate(client, existing.rosterPeriodId);
        if (!period) throw new NotFoundError(`Roster period ${existing.rosterPeriodId} not found`);
        assertScopeWriteAccess(actor, period.scope, period.podId);

        if (actor.role !== 'ops_manager') {
          if (!existing.brandId) {
            throw new ForbiddenError('Pod Leads cannot acknowledge unbranded or company-level conflicts');
          }
          const brand = await organizationRepo.findBrandById(client, existing.brandId);
          if (!brand) throw new NotFoundError(`Brand ${existing.brandId} not found`);
          assertPodAccess(actor, brand.podId);
          if (existing.employeeId) {
            const affectedEmp = await organizationRepo.findEmployeeById(client, existing.employeeId);
            if (affectedEmp) assertPodAccess(actor, affectedEmp.podId);
          }
        }
        const updated = await rosterRepo.acknowledgeConflict(client, conflictId, note);
        await rosterRepo.appendAuditLog(client, {
          id: `aud-${crypto.randomUUID()}`,
          requestId,
          actorUserId: actor.userId,
          actorEmail: actor.email,
          action: 'CONFLICT_ACKNOWLEDGED',
          entityType: 'scheduling_conflict',
          entityId: conflictId,
          podId: period.podId,
          afterState: { note },
        });
        return { conflict: updated };
      });
    },

    async getReportsOverview(actor: AuthenticatedUser, params: { month: number; year: number }) {
      const state = await rosterRepo.loadEngineState(db);
      if (actor.role !== 'ops_manager' && !actor.podId) {
        throw new ForbiddenError('Restricted role requires an assigned pod');
      }
      const period =
        actor.role === 'ops_manager'
          ? state.rosterPeriods.find(
              (rp) => rp.month === params.month && rp.year === params.year && rp.scope === 'company',
            )
          : state.rosterPeriods.find(
              (rp) =>
                rp.month === params.month &&
                rp.year === params.year &&
                rp.scope === 'pod' &&
                rp.podId === actor.podId,
            );
      if (!period) {
        return { period: null, coveragePercent: 100, openConflictsCount: 0, brandCoverage: [] };
      }
      const assignments = state.rosterAssignments.filter((a) => a.rosterPeriodId === period.id);
      const validation = validateRosterPeriod({
        rosterPeriod: period,
        assignments,
        state,
        previousConflicts: state.conflicts,
      });
      const allowedBrandIds = new Set(
        state.brands
          .filter((b) => b.isActive && (actor.role === 'ops_manager' || b.podId === actor.podId))
          .map((b) => b.id),
      );
      const opCells = validation.coverageMatrix.filter(
        (c) => c.isOperating && allowedBrandIds.has(c.brandId),
      );
      const covCount = opCells.filter((c) => c.status === 'covered').length;
      const coveragePercent =
        opCells.length > 0 ? Math.round((covCount / opCells.length) * 1000) / 10 : 100;

      const brandCoverage = state.brands
        .filter((b) => allowedBrandIds.has(b.id))
        .map((brand) => {
          const cells = opCells.filter((c) => c.brandId === brand.id);
          const covered = cells.filter((c) => c.status === 'covered').length;
          return {
            brandId: brand.id,
            brandCode: brand.brandCode,
            name: brand.name,
            operatingSlots: cells.length,
            coveredSlots: covered,
            coveragePercent: cells.length > 0 ? Math.round((covered / cells.length) * 1000) / 10 : 100,
          };
        });

      return {
        period,
        coveragePercent,
        openConflictsCount: state.conflicts.filter(
          (c) =>
            c.rosterPeriodId === period.id &&
            c.status === 'open' &&
            (actor.role === 'ops_manager' || (c.brandId !== null && allowedBrandIds.has(c.brandId))),
        ).length,
        brandCoverage,
      };
    },
  };
}
