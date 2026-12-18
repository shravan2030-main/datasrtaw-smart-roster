import crypto from 'node:crypto';
import argon2 from 'argon2';
import { createInitialDatabaseState } from '../../../src/data/seedData';
import { generateMonthlyRoster } from '../../../src/engine';
import type { RosterDatabaseState } from '../../../src/types/roster';
import type { DbPool } from '../db/types';
import { withTransaction } from '../db/transaction';
import { NotFoundError } from '../errors/AppError';
import { authRepo } from '../repositories/auth.repo';
import { organizationRepo } from '../repositories/organization.repo';
import { rosterRepo } from '../repositories/roster.repo';
import { rulesRepo } from '../repositories/rules.repo';

const DEV_MANAGER_FALLBACK_PASSWORD = 'DataStrawOps#2026';
const DEV_POD_LEAD_FALLBACK_PASSWORD = 'PodLead#2026';

export interface SeedUserCredentials {
  managerPassword?: string;
  podLeadPassword?: string;
  isProduction?: boolean;
}

function resolveInitialPassword(params: {
  explicit?: string;
  envValue?: string;
  devFallback: string;
  label: string;
  isProduction: boolean;
}): string {
  const candidate = params.explicit ?? params.envValue;
  if (params.isProduction) {
    if (!candidate || candidate.length < 12) {
      throw new Error(
        `Production seed aborted: ${params.label} must be explicitly supplied (>= 12 chars); fallback passwords are disabled in production`,
      );
    }
    if (
      candidate === DEV_MANAGER_FALLBACK_PASSWORD ||
      candidate === DEV_POD_LEAD_FALLBACK_PASSWORD
    ) {
      throw new Error(
        `Production seed aborted: ${params.label} cannot use a default development password`,
      );
    }
    return candidate;
  }
  return candidate ?? params.devFallback;
}

export async function resetUserPasswordExplicit(
  db: DbPool,
  params: {
    email: string;
    newPassword: string;
    authorizedBy: string;
    confirmationCode: string;
    requestId?: string;
  },
): Promise<{ userId: string; email: string }> {
  if (params.confirmationCode !== 'CONFIRM_PASSWORD_RESET') {
    throw new Error('Password reset denied: invalid authorization confirmation code');
  }
  if (!params.authorizedBy || params.authorizedBy.trim().length < 2) {
    throw new Error('Password reset denied: authorizedBy actor is required');
  }
  if (!params.newPassword || params.newPassword.length < 12) {
    throw new Error('Password reset rejected: new password must be at least 12 characters');
  }
  if (
    params.newPassword === DEV_MANAGER_FALLBACK_PASSWORD ||
    params.newPassword === DEV_POD_LEAD_FALLBACK_PASSWORD
  ) {
    throw new Error('Password reset rejected: cannot reset to a default development password');
  }

  const newHash = await argon2.hash(params.newPassword, { type: argon2.argon2id });

  return withTransaction(db, async (client) => {
    const existing = await authRepo.findUserByEmail(client, params.email);
    if (!existing) {
      throw new NotFoundError(`User ${params.email} not found`);
    }
    await authRepo.updatePasswordHash(client, existing.id, newHash);
    await authRepo.revokeAllUserSessions(client, existing.id);
    await rosterRepo.appendAuditLog(client, {
      id: `aud-${crypto.randomUUID()}`,
      requestId: params.requestId,
      actorUserId: null,
      actorEmail: params.authorizedBy,
      action: 'AUTH_PASSWORD_RESET',
      entityType: 'user',
      entityId: existing.id,
      podId: existing.podId,
    });
    return { userId: existing.id, email: existing.email };
  });
}

export async function seedDatabaseFromState(
  db: DbPool,
  inputState: RosterDatabaseState = createInitialDatabaseState(),
  creds: SeedUserCredentials = {},
): Promise<{ rosterPeriodId: string }> {
  const isProduction = creds.isProduction ?? process.env.NODE_ENV === 'production';

  return withTransaction(db, async (client) => {
    // 1. Insert pods first with null leadEmployeeId to break circular FK
    for (const p of inputState.pods) {
      await organizationRepo.upsertPod(client, { ...p, leadEmployeeId: null });
    }

    // 2. Insert employees
    for (const e of inputState.employees) {
      await organizationRepo.upsertEmployee(client, e);
    }

    // 3. Restore pod leads
    for (const p of inputState.pods) {
      await organizationRepo.upsertPod(client, p);
    }

    // 4. Brands & Processes
    for (const b of inputState.brands) {
      await organizationRepo.upsertBrand(client, b);
    }
    for (const pr of inputState.processes) {
      await organizationRepo.upsertProcess(client, pr);
    }

    // 5. Many-to-many assignments
    for (const ba of inputState.employeeBrandAssignments) {
      await client.query(
        `INSERT INTO employee_brand_assignments (id, employee_id, brand_id, role_type)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (employee_id, brand_id) DO UPDATE SET role_type = EXCLUDED.role_type`,
        [ba.id, ba.employeeId, ba.brandId, ba.roleType],
      );
    }
    for (const pa of inputState.employeeProcessAssignments) {
      await client.query(
        `INSERT INTO employee_process_assignments (id, employee_id, process_id, brand_id)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT DO NOTHING`,
        [pa.id, pa.employeeId, pa.processId, pa.brandId],
      );
    }

    // 6. Rules, Holidays, Availability, Leaves, Settings
    for (const r of inputState.brandProcessRules) {
      await rulesRepo.upsertRule(client, r);
    }
    for (const h of inputState.publicHolidays) {
      await rulesRepo.createHoliday(client, h);
    }
    for (const av of inputState.availabilityOverrides) {
      await rulesRepo.upsertAvailability(client, av);
    }
    for (const lv of inputState.leaves) {
      await client.query(
        `INSERT INTO leaves (id, employee_id, leave_type, start_date, end_date, status, reason, approved_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO NOTHING`,
        [lv.id, lv.employeeId, lv.leaveType, lv.startDate, lv.endDate, lv.status, lv.reason, lv.approvedBy],
      );
    }
    await rulesRepo.updateSettings(client, inputState.settings);

    // 7. Create initial users ONLY if absent (never overwrite passwords or reactivate disabled users)
    const mgrExisting = await authRepo.findUserById(client, 'usr-ops-mgr');
    if (!mgrExisting) {
      const mgrPassword = resolveInitialPassword({
        explicit: creds.managerPassword,
        envValue: process.env.SEED_MANAGER_PASSWORD,
        devFallback: DEV_MANAGER_FALLBACK_PASSWORD,
        label: 'SEED_MANAGER_PASSWORD',
        isProduction,
      });
      const managerHash = await argon2.hash(mgrPassword, { type: argon2.argon2id });
      await authRepo.createUserIfAbsent(client, {
        id: 'usr-ops-mgr',
        employeeId: null,
        email: inputState.settings.managerEmail,
        fullName: inputState.settings.managerName,
        passwordHash: managerHash,
        role: 'ops_manager',
        podId: null,
      });
    }

    let cachedPodLeadHash: string | null = null;
    for (const pod of inputState.pods) {
      if (!pod.leadEmployeeId) continue;
      const lead = inputState.employees.find((e) => e.id === pod.leadEmployeeId);
      if (!lead) continue;
      const userId = `usr-lead-${pod.id}`;
      const existingById = await authRepo.findUserById(client, userId);
      const existingByEmail = existingById ? existingById : await authRepo.findUserByEmail(client, lead.email);
      if (existingByEmail) continue;

      if (!cachedPodLeadHash) {
        const podLeadPassword = resolveInitialPassword({
          explicit: creds.podLeadPassword,
          envValue: process.env.SEED_POD_LEAD_PASSWORD,
          devFallback: DEV_POD_LEAD_FALLBACK_PASSWORD,
          label: 'SEED_POD_LEAD_PASSWORD',
          isProduction,
        });
        cachedPodLeadHash = await argon2.hash(podLeadPassword, { type: argon2.argon2id });
      }
      await authRepo.createUserIfAbsent(client, {
        id: userId,
        employeeId: lead.id,
        email: lead.email,
        fullName: lead.fullName,
        passwordHash: cachedPodLeadHash,
        role: 'pod_lead',
        podId: pod.id,
      });
    }

    // 8. Seed or generate initial roster period
    const existingPeriods = await rosterRepo.listPeriods(client);
    if (inputState.rosterPeriods.length > 0) {
      for (const rp of inputState.rosterPeriods) {
        await rosterRepo.upsertPeriod(client, rp);
        await rosterRepo.replacePeriodAssignments(
          client,
          rp.id,
          inputState.rosterAssignments.filter((a) => a.rosterPeriodId === rp.id),
        );
        await rosterRepo.replacePeriodConflicts(
          client,
          rp.id,
          inputState.conflicts.filter((c) => c.rosterPeriodId === rp.id),
        );
      }
      return { rosterPeriodId: inputState.rosterPeriods[0].id };
    }

    if (existingPeriods.length === 0) {
      const hydrated = await rosterRepo.loadEngineState(client);
      const gen = generateMonthlyRoster({
        month: hydrated.settings.defaultMonth,
        year: hydrated.settings.defaultYear,
        scope: 'company',
        podId: null,
        state: hydrated,
      });
      await rosterRepo.upsertPeriod(client, gen.rosterPeriod);
      await rosterRepo.replacePeriodAssignments(client, gen.rosterPeriod.id, gen.assignments);
      await rosterRepo.replacePeriodConflicts(client, gen.rosterPeriod.id, gen.conflicts);
      await rosterRepo.recordRosterVersion(client, {
        rosterPeriodId: gen.rosterPeriod.id,
        versionNumber: 1,
        triggerAction: 'generate',
        createdByUserId: 'usr-ops-mgr',
        coveragePercent: gen.stats.coveragePercent,
        openCriticalCount: gen.stats.criticalConflicts,
        openHighCount: gen.stats.highConflicts,
        assignments: gen.assignments,
        conflicts: gen.conflicts,
      });
      return { rosterPeriodId: gen.rosterPeriod.id };
    }

    return { rosterPeriodId: existingPeriods[0].id };
  });
}
