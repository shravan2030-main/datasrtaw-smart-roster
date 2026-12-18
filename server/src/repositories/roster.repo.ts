import type {
  RosterAssignment,
  RosterChangeLog,
  RosterDatabaseState,
  RosterPeriod,
  SchedulingConflict,
} from '../../../src/types/roster';
import type { Queryable } from '../db/types';
import { toIsoDate, toIsoTimestamp, toNullableIsoTimestamp, type DbRow } from './mappers';
import { organizationRepo } from './organization.repo';
import { rulesRepo } from './rules.repo';

export interface RosterPeriodWithVersion extends RosterPeriod {
  version: number;
}

export const mapPeriod = (r: DbRow): RosterPeriodWithVersion => ({
  id: String(r.id),
  month: Number(r.month),
  year: Number(r.year),
  scope: r.scope as RosterPeriod['scope'],
  podId: (r.pod_id as string | null) ?? null,
  status: r.status as RosterPeriod['status'],
  generatedAt: toIsoTimestamp(r.generated_at),
  publishedAt: toNullableIsoTimestamp(r.published_at),
  notes: String(r.notes ?? ''),
  version: Number(r.version ?? 1),
});

export const mapAssignment = (r: DbRow): RosterAssignment => ({
  id: String(r.id),
  rosterPeriodId: String(r.roster_period_id),
  employeeId: String(r.employee_id),
  date: toIsoDate(r.date),
  status: r.status as RosterAssignment['status'],
  allocations: (r.allocations as RosterAssignment['allocations']) ?? [],
  isManualOverride: Boolean(r.is_manual_override),
  overrideReason: (r.override_reason as string | undefined) ?? undefined,
  updatedAt: toIsoTimestamp(r.updated_at),
  version: Number(r.version ?? 1),
});

export const mapConflict = (r: DbRow): SchedulingConflict => ({
  id: String(r.id),
  rosterPeriodId: String(r.roster_period_id),
  severity: r.severity as SchedulingConflict['severity'],
  type: r.type as SchedulingConflict['type'],
  date: toIsoDate(r.date),
  brandId: (r.brand_id as string | null) ?? null,
  processId: (r.process_id as string | null) ?? null,
  employeeId: (r.employee_id as string | null) ?? null,
  title: String(r.title),
  description: String(r.description),
  suggestedResolution: String(r.suggested_resolution),
  recommendedEmployeeIds: Array.isArray(r.recommended_employee_ids)
    ? r.recommended_employee_ids.map(String)
    : [],
  requiredStaffing:
    r.required_staffing !== null && r.required_staffing !== undefined
      ? Number(r.required_staffing)
      : undefined,
  availableStaffing:
    r.available_staffing !== null && r.available_staffing !== undefined
      ? Number(r.available_staffing)
      : undefined,
  gapReason: (r.gap_reason as string | undefined) ?? undefined,
  status: r.status as SchedulingConflict['status'],
  resolutionNote: (r.resolution_note as string | undefined) ?? undefined,
  resolvedAt: (r.resolved_at ? toIsoTimestamp(r.resolved_at) : undefined),
  createdAt: toIsoTimestamp(r.created_at),
  version: Number(r.version ?? 1),
});

export const mapChangeLog = (r: DbRow): RosterChangeLog => ({
  id: String(r.id),
  timestamp: toIsoTimestamp(r.timestamp),
  actor: String(r.actor),
  action: String(r.action),
  details: String(r.details),
  affectedDate: r.affected_date ? toIsoDate(r.affected_date) : undefined,
  affectedEmployeeId: (r.affected_employee_id as string | undefined) ?? undefined,
  affectedBrandId: (r.affected_brand_id as string | undefined) ?? undefined,
});

export const rosterRepo = {
  async listPeriods(db: Queryable): Promise<RosterPeriodWithVersion[]> {
    const res = await db.query<DbRow>(
      'SELECT * FROM roster_periods ORDER BY year DESC, month DESC, id ASC',
    );
    return res.rows.map(mapPeriod);
  },

  async findPeriodById(db: Queryable, id: string): Promise<RosterPeriodWithVersion | null> {
    const res = await db.query<DbRow>('SELECT * FROM roster_periods WHERE id = $1', [id]);
    return res.rows[0] ? mapPeriod(res.rows[0]) : null;
  },

  async findPeriodForUpdate(db: Queryable, id: string): Promise<RosterPeriodWithVersion | null> {
    const res = await db.query<DbRow>('SELECT * FROM roster_periods WHERE id = $1 FOR UPDATE', [
      id,
    ]);
    return res.rows[0] ? mapPeriod(res.rows[0]) : null;
  },

  async upsertPeriod(
    db: Queryable,
    period: RosterPeriod,
    expectedVersion?: number,
  ): Promise<RosterPeriodWithVersion | null> {
    if (expectedVersion !== undefined) {
      const res = await db.query<DbRow>(
        `UPDATE roster_periods SET
           status = $2,
           generated_at = $3,
           published_at = $4,
           notes = $5,
           version = version + 1
         WHERE id = $1 AND version = $6
         RETURNING *`,
        [
          period.id,
          period.status,
          period.generatedAt,
          period.publishedAt,
          period.notes,
          expectedVersion,
        ],
      );
      return res.rows[0] ? mapPeriod(res.rows[0]) : null;
    }

    const res = await db.query<DbRow>(
      `INSERT INTO roster_periods (id, month, year, scope, pod_id, status, generated_at, published_at, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (id) DO UPDATE SET
         status = EXCLUDED.status,
         generated_at = EXCLUDED.generated_at,
         published_at = EXCLUDED.published_at,
         notes = EXCLUDED.notes,
         version = roster_periods.version + 1
       RETURNING *`,
      [
        period.id,
        period.month,
        period.year,
        period.scope,
        period.podId,
        period.status,
        period.generatedAt,
        period.publishedAt,
        period.notes,
      ],
    );
    return mapPeriod(res.rows[0]);
  },

  async listAssignmentsByPeriod(db: Queryable, periodId: string): Promise<RosterAssignment[]> {
    const res = await db.query<DbRow>(
      'SELECT * FROM roster_assignments WHERE roster_period_id = $1 ORDER BY date ASC, employee_id ASC',
      [periodId],
    );
    return res.rows.map(mapAssignment);
  },

  async listAllAssignments(db: Queryable): Promise<RosterAssignment[]> {
    const res = await db.query<DbRow>(
      'SELECT * FROM roster_assignments ORDER BY date ASC, employee_id ASC',
    );
    return res.rows.map(mapAssignment);
  },

  async replacePeriodAssignments(
    db: Queryable,
    periodId: string,
    assignments: RosterAssignment[],
  ): Promise<void> {
    await db.query('DELETE FROM roster_assignments WHERE roster_period_id = $1', [periodId]);
    for (const a of assignments) {
      await db.query(
        `INSERT INTO roster_assignments (
           id, roster_period_id, employee_id, date, status, allocations, is_manual_override, override_reason
         )
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)`,
        [
          a.id,
          periodId,
          a.employeeId,
          a.date,
          a.status,
          JSON.stringify(a.allocations ?? []),
          a.isManualOverride,
          a.overrideReason ?? null,
        ],
      );
    }
  },

  async upsertSingleAssignment(db: Queryable, a: RosterAssignment): Promise<RosterAssignment> {
    const res = await db.query<DbRow>(
      `INSERT INTO roster_assignments (
         id, roster_period_id, employee_id, date, status, allocations, is_manual_override, override_reason
       )
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
       ON CONFLICT (roster_period_id, employee_id, date) DO UPDATE SET
         status = EXCLUDED.status,
         allocations = EXCLUDED.allocations,
         is_manual_override = EXCLUDED.is_manual_override,
         override_reason = EXCLUDED.override_reason,
         version = roster_assignments.version + 1
       RETURNING *`,
      [
        a.id,
        a.rosterPeriodId,
        a.employeeId,
        a.date,
        a.status,
        JSON.stringify(a.allocations ?? []),
        a.isManualOverride,
        a.overrideReason ?? null,
      ],
    );
    return mapAssignment(res.rows[0]);
  },

  async listConflictsByPeriod(db: Queryable, periodId: string): Promise<SchedulingConflict[]> {
    const res = await db.query<DbRow>(
      'SELECT * FROM scheduling_conflicts WHERE roster_period_id = $1 ORDER BY date ASC, id ASC',
      [periodId],
    );
    return res.rows.map(mapConflict);
  },

  async listAllConflicts(db: Queryable): Promise<SchedulingConflict[]> {
    const res = await db.query<DbRow>('SELECT * FROM scheduling_conflicts ORDER BY date ASC, id ASC');
    return res.rows.map(mapConflict);
  },

  async findConflictById(db: Queryable, conflictId: string): Promise<SchedulingConflict | null> {
    const res = await db.query<DbRow>('SELECT * FROM scheduling_conflicts WHERE id = $1', [
      conflictId,
    ]);
    return res.rows[0] ? mapConflict(res.rows[0]) : null;
  },

  async replacePeriodConflicts(
    db: Queryable,
    periodId: string,
    conflicts: SchedulingConflict[],
  ): Promise<void> {
    await db.query('DELETE FROM scheduling_conflicts WHERE roster_period_id = $1', [periodId]);
    for (const c of conflicts) {
      await db.query(
        `INSERT INTO scheduling_conflicts (
           id, roster_period_id, severity, type, date, brand_id, process_id, employee_id,
           title, description, suggested_resolution, recommended_employee_ids,
           required_staffing, available_staffing, gap_reason, status, resolution_note, resolved_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)`,
        [
          c.id,
          periodId,
          c.severity,
          c.type,
          c.date,
          c.brandId,
          c.processId,
          c.employeeId,
          c.title,
          c.description,
          c.suggestedResolution,
          c.recommendedEmployeeIds ?? [],
          c.requiredStaffing ?? null,
          c.availableStaffing ?? null,
          c.gapReason ?? null,
          c.status,
          c.resolutionNote ?? null,
          c.resolvedAt ?? null,
        ],
      );
    }
  },

  async acknowledgeConflict(
    db: Queryable,
    conflictId: string,
    note: string,
  ): Promise<SchedulingConflict | null> {
    const res = await db.query<DbRow>(
      `UPDATE scheduling_conflicts SET
         status = 'acknowledged',
         resolution_note = $2,
         resolved_at = NOW(),
         version = version + 1
       WHERE id = $1
       RETURNING *`,
      [conflictId, note],
    );
    return res.rows[0] ? mapConflict(res.rows[0]) : null;
  },

  async recordRosterVersion(
    db: Queryable,
    params: {
      rosterPeriodId: string;
      versionNumber: number;
      triggerAction:
        | 'generate'
        | 'manual_edit'
        | 'leave_approval'
        | 'conflict_resolution'
        | 'publish'
        | 'revalidate';
      createdByUserId: string | null;
      coveragePercent: number;
      openCriticalCount: number;
      openHighCount: number;
      assignments: RosterAssignment[];
      conflicts: SchedulingConflict[];
    },
  ): Promise<void> {
    await db.query(
      `INSERT INTO roster_versions (
         id, roster_period_id, version_number, trigger_action, created_by_user_id,
         coverage_percent, open_critical_count, open_high_count,
         assignments_snapshot, conflicts_snapshot
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb)
       ON CONFLICT (roster_period_id, version_number) DO NOTHING`,
      [
        `rv-${params.rosterPeriodId}-v${params.versionNumber}`,
        params.rosterPeriodId,
        params.versionNumber,
        params.triggerAction,
        params.createdByUserId,
        params.coveragePercent,
        params.openCriticalCount,
        params.openHighCount,
        JSON.stringify(params.assignments),
        JSON.stringify(params.conflicts),
      ],
    );
  },

  async appendChangeLog(db: Queryable, log: RosterChangeLog): Promise<void> {
    await db.query(
      `INSERT INTO roster_change_logs (
         id, timestamp, actor, action, details, affected_date, affected_employee_id, affected_brand_id
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        log.id,
        log.timestamp,
        log.actor,
        log.action,
        log.details,
        log.affectedDate ?? null,
        log.affectedEmployeeId ?? null,
        log.affectedBrandId ?? null,
      ],
    );
  },

  async appendAuditLog(
    db: Queryable,
    entry: {
      id: string;
      requestId?: string;
      actorUserId: string | null;
      actorEmail: string;
      action: string;
      entityType: string;
      entityId: string;
      podId?: string | null;
      beforeState?: unknown;
      afterState?: unknown;
    },
  ): Promise<void> {
    await db.query(
      `INSERT INTO audit_logs (
         id, request_id, actor_user_id, actor_email, action, entity_type, entity_id,
         pod_id, before_state, after_state
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb)`,
      [
        entry.id,
        entry.requestId ?? null,
        entry.actorUserId,
        entry.actorEmail,
        entry.action,
        entry.entityType,
        entry.entityId,
        entry.podId ?? null,
        entry.beforeState ? JSON.stringify(entry.beforeState) : null,
        entry.afterState ? JSON.stringify(entry.afterState) : null,
      ],
    );
  },

  async listChangeLogs(db: Queryable, limit = 50): Promise<RosterChangeLog[]> {
    const res = await db.query<DbRow>(
      'SELECT * FROM roster_change_logs ORDER BY timestamp DESC LIMIT $1',
      [limit],
    );
    return res.rows.map(mapChangeLog);
  },

  /**
   * Hydrates the full RosterDatabaseState cleanly inside a DB client/transaction
   * so the pure TypeScript scheduling engine runs with authoritative database rows.
   * When given a single transactional DbClient (no .connect()), queries execute sequentially
   * to avoid node-postgres single-client pipelining contention.
   */
  async loadEngineState(db: Queryable): Promise<RosterDatabaseState> {
    const canParallelize = typeof (db as { connect?: unknown }).connect === 'function';
    if (canParallelize) {
      const [
        pods,
        employees,
        brands,
        processes,
        employeeBrandAssignments,
        employeeProcessAssignments,
        brandProcessRules,
        leaves,
        availabilityOverrides,
        publicHolidays,
        rosterPeriods,
        rosterAssignments,
        conflicts,
        changeLogs,
        settings,
      ] = await Promise.all([
        organizationRepo.listPods(db),
        organizationRepo.listEmployees(db),
        organizationRepo.listBrands(db),
        organizationRepo.listProcesses(db),
        organizationRepo.listBrandAssignments(db),
        organizationRepo.listProcessAssignments(db),
        rulesRepo.listRules(db),
        rulesRepo.listLeaves(db),
        rulesRepo.listAvailability(db),
        rulesRepo.listHolidays(db),
        this.listPeriods(db),
        this.listAllAssignments(db),
        this.listAllConflicts(db),
        this.listChangeLogs(db, 100),
        rulesRepo.getSettings(db),
      ]);

      return {
        pods,
        employees,
        brands,
        processes,
        employeeBrandAssignments,
        employeeProcessAssignments,
        brandProcessRules,
        leaves,
        availabilityOverrides,
        publicHolidays,
        rosterPeriods,
        rosterAssignments,
        conflicts,
        changeLogs,
        settings,
      };
    }

    const pods = await organizationRepo.listPods(db);
    const employees = await organizationRepo.listEmployees(db);
    const brands = await organizationRepo.listBrands(db);
    const processes = await organizationRepo.listProcesses(db);
    const employeeBrandAssignments = await organizationRepo.listBrandAssignments(db);
    const employeeProcessAssignments = await organizationRepo.listProcessAssignments(db);
    const brandProcessRules = await rulesRepo.listRules(db);
    const leaves = await rulesRepo.listLeaves(db);
    const availabilityOverrides = await rulesRepo.listAvailability(db);
    const publicHolidays = await rulesRepo.listHolidays(db);
    const rosterPeriods = await this.listPeriods(db);
    const rosterAssignments = await this.listAllAssignments(db);
    const conflicts = await this.listAllConflicts(db);
    const changeLogs = await this.listChangeLogs(db, 100);
    const settings = await rulesRepo.getSettings(db);

    return {
      pods,
      employees,
      brands,
      processes,
      employeeBrandAssignments,
      employeeProcessAssignments,
      brandProcessRules,
      leaves,
      availabilityOverrides,
      publicHolidays,
      rosterPeriods,
      rosterAssignments,
      conflicts,
      changeLogs,
      settings,
    };
  },
};
