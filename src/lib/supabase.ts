import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  Brand,
  BrandProcessRule,
  Employee,
  EmployeeAvailabilityOverride,
  EmployeeBrandAssignment,
  EmployeeProcessAssignment,
  LeaveRequest,
  Pod,
  Process,
  PublicHoliday,
  RosterAssignment,
  RosterChangeLog,
  RosterDatabaseState,
  RosterPeriod,
  SchedulingConflict,
} from '../types/roster';
import { createInitialDatabaseState } from '../data/seedData';

const STORAGE_KEY = 'datastraw_smart_roster_db_v1';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl!, supabaseAnonKey!)
  : null;

export interface RosterPersistenceAdapter {
  mode: 'supabase' | 'local_demo';
  loadState(): Promise<RosterDatabaseState>;
  saveState(state: RosterDatabaseState): Promise<void>;
  resetToSeed(): Promise<RosterDatabaseState>;
}

/**
 * Schema mappers aligning camelCase TypeScript models with snake_case PostgreSQL columns
 * defined in supabase/migrations/001_initial_schema.sql.
 */
type DbRow = Record<string, unknown>;

export const dbMappers = {
  podFromDb: (r: DbRow): Pod => ({
    id: String(r.id),
    name: String(r.name),
    description: String(r.description ?? ''),
    leadEmployeeId: (r.lead_employee_id as string | null) ?? null,
    color: String(r.color ?? '#4f46e5'),
    isActive: Boolean(r.is_active ?? true),
    createdAt: String(r.created_at ?? ''),
    updatedAt: String(r.updated_at ?? ''),
  }),
  podToDb: (p: Pod): DbRow => ({
    id: p.id,
    name: p.name,
    description: p.description,
    lead_employee_id: p.leadEmployeeId,
    color: p.color,
    is_active: p.isActive,
  }),

  employeeFromDb: (r: DbRow): Employee => ({
    id: String(r.id),
    employeeCode: String(r.employee_code),
    fullName: String(r.full_name),
    email: String(r.email),
    phone: String(r.phone ?? ''),
    podId: (r.pod_id as string | null) ?? null,
    designation: String(r.designation),
    employmentStatus: r.employment_status as Employee['employmentStatus'],
    preferredWeeklyOff: (r.preferred_weekly_off as number | null) ?? null,
    joiningDate: String(r.joining_date),
    publicHolidayAvailable: Boolean(r.public_holiday_available),
    restrictedDaysOfWeek: (r.restricted_days_of_week as number[]) ?? [],
    availabilityNotes: String(r.availability_notes ?? ''),
    compOffBalance: Number(r.comp_off_balance ?? 0),
    createdAt: String(r.created_at ?? ''),
    updatedAt: String(r.updated_at ?? ''),
  }),
  employeeToDb: (e: Employee): DbRow => ({
    id: e.id,
    employee_code: e.employeeCode,
    full_name: e.fullName,
    email: e.email,
    phone: e.phone,
    pod_id: e.podId,
    designation: e.designation,
    employment_status: e.employmentStatus,
    preferred_weekly_off: e.preferredWeeklyOff,
    joining_date: e.joiningDate,
    public_holiday_available: e.publicHolidayAvailable,
    restricted_days_of_week: e.restrictedDaysOfWeek,
    availability_notes: e.availabilityNotes,
    comp_off_balance: e.compOffBalance,
  }),

  brandFromDb: (r: DbRow): Brand => ({
    id: String(r.id),
    brandCode: String(r.brand_code),
    name: String(r.name),
    description: String(r.description ?? ''),
    podId: (r.pod_id as string | null) ?? null,
    tier: (r.tier as Brand['tier']) ?? 'standard',
    isActive: Boolean(r.is_active ?? true),
    createdAt: String(r.created_at ?? ''),
    updatedAt: String(r.updated_at ?? ''),
  }),
  brandToDb: (b: Brand): DbRow => ({
    id: b.id,
    brand_code: b.brandCode,
    name: b.name,
    description: b.description,
    pod_id: b.podId,
    tier: b.tier,
    is_active: b.isActive,
  }),

  processFromDb: (r: DbRow): Process => ({
    id: String(r.id),
    code: String(r.code),
    name: String(r.name),
    description: String(r.description ?? ''),
    defaultCalendar: r.default_calendar as Process['defaultCalendar'],
    defaultMinStaffing: Number(r.default_min_staffing ?? 1),
    isActive: Boolean(r.is_active ?? true),
    createdAt: String(r.created_at ?? ''),
    updatedAt: String(r.updated_at ?? ''),
  }),
  processToDb: (p: Process): DbRow => ({
    id: p.id,
    code: p.code,
    name: p.name,
    description: p.description,
    default_calendar: p.defaultCalendar,
    default_min_staffing: p.defaultMinStaffing,
    is_active: p.isActive,
  }),

  ebaFromDb: (r: DbRow): EmployeeBrandAssignment => ({
    id: String(r.id),
    employeeId: String(r.employee_id),
    brandId: String(r.brand_id),
    roleType: r.role_type as EmployeeBrandAssignment['roleType'],
    createdAt: String(r.created_at ?? ''),
  }),
  ebaToDb: (eba: EmployeeBrandAssignment): DbRow => ({
    id: eba.id,
    employee_id: eba.employeeId,
    brand_id: eba.brandId,
    role_type: eba.roleType,
  }),

  epaFromDb: (r: DbRow): EmployeeProcessAssignment => ({
    id: String(r.id),
    employeeId: String(r.employee_id),
    processId: String(r.process_id),
    brandId: (r.brand_id as string | null) ?? null,
    createdAt: String(r.created_at ?? ''),
  }),
  epaToDb: (epa: EmployeeProcessAssignment): DbRow => ({
    id: epa.id,
    employee_id: epa.employeeId,
    process_id: epa.processId,
    brand_id: epa.brandId,
  }),

  bprFromDb: (r: DbRow): BrandProcessRule => ({
    id: String(r.id),
    brandId: String(r.brand_id),
    processId: String(r.process_id),
    operatingCalendar: r.operating_calendar as BrandProcessRule['operatingCalendar'],
    minDailyStaffing: Number(r.min_daily_staffing ?? 1),
    dayOfWeekMinOverride: (r.day_of_week_min_override as Record<number, number>) ?? {},
    isActive: Boolean(r.is_active ?? true),
    createdAt: String(r.created_at ?? ''),
    updatedAt: String(r.updated_at ?? ''),
  }),
  bprToDb: (bpr: BrandProcessRule): DbRow => ({
    id: bpr.id,
    brand_id: bpr.brandId,
    process_id: bpr.processId,
    operating_calendar: bpr.operatingCalendar,
    min_daily_staffing: bpr.minDailyStaffing,
    day_of_week_min_override: bpr.dayOfWeekMinOverride,
    is_active: bpr.isActive,
  }),

  availabilityFromDb: (r: DbRow): EmployeeAvailabilityOverride => ({
    id: String(r.id),
    employeeId: String(r.employee_id),
    date: String(r.date),
    status: r.status as EmployeeAvailabilityOverride['status'],
    reason: String(r.reason ?? ''),
    createdAt: String(r.created_at ?? ''),
  }),
  availabilityToDb: (a: EmployeeAvailabilityOverride): DbRow => ({
    id: a.id,
    employee_id: a.employeeId,
    date: a.date,
    status: a.status,
    reason: a.reason,
  }),

  leaveFromDb: (r: DbRow): LeaveRequest => ({
    id: String(r.id),
    employeeId: String(r.employee_id),
    leaveType: r.leave_type as LeaveRequest['leaveType'],
    startDate: String(r.start_date),
    endDate: String(r.end_date),
    status: r.status as LeaveRequest['status'],
    reason: String(r.reason ?? ''),
    approvedBy: (r.approved_by as string | null) ?? null,
    createdAt: String(r.created_at ?? ''),
    updatedAt: String(r.updated_at ?? ''),
  }),
  leaveToDb: (l: LeaveRequest): DbRow => ({
    id: l.id,
    employee_id: l.employeeId,
    leave_type: l.leaveType,
    start_date: l.startDate,
    end_date: l.endDate,
    status: l.status,
    reason: l.reason,
    approved_by: l.approvedBy,
  }),

  holidayFromDb: (r: DbRow): PublicHoliday => ({
    id: String(r.id),
    date: String(r.date),
    name: String(r.name),
    isNational: Boolean(r.is_national ?? true),
    description: String(r.description ?? ''),
    createdAt: String(r.created_at ?? ''),
  }),
  holidayToDb: (h: PublicHoliday): DbRow => ({
    id: h.id,
    date: h.date,
    name: h.name,
    is_national: h.isNational,
    description: h.description,
  }),

  periodFromDb: (r: DbRow): RosterPeriod => ({
    id: String(r.id),
    month: Number(r.month),
    year: Number(r.year),
    scope: r.scope as RosterPeriod['scope'],
    podId: (r.pod_id as string | null) ?? null,
    status: r.status as RosterPeriod['status'],
    generatedAt: String(r.generated_at ?? ''),
    publishedAt: (r.published_at as string | null) ?? null,
    notes: String(r.notes ?? ''),
  }),
  periodToDb: (rp: RosterPeriod): DbRow => ({
    id: rp.id,
    month: rp.month,
    year: rp.year,
    scope: rp.scope,
    pod_id: rp.podId,
    status: rp.status,
    generated_at: rp.generatedAt,
    published_at: rp.publishedAt,
    notes: rp.notes,
  }),

  assignmentFromDb: (r: DbRow): RosterAssignment => ({
    id: String(r.id),
    rosterPeriodId: String(r.roster_period_id),
    employeeId: String(r.employee_id),
    date: String(r.date),
    status: r.status as RosterAssignment['status'],
    allocations: (r.allocations as RosterAssignment['allocations']) ?? [],
    isManualOverride: Boolean(r.is_manual_override ?? false),
    overrideReason: (r.override_reason as string | undefined) ?? undefined,
    updatedAt: String(r.updated_at ?? ''),
  }),
  assignmentToDb: (a: RosterAssignment): DbRow => ({
    id: a.id,
    roster_period_id: a.rosterPeriodId,
    employee_id: a.employeeId,
    date: a.date,
    status: a.status,
    allocations: a.allocations,
    is_manual_override: a.isManualOverride,
    override_reason: a.overrideReason ?? null,
  }),

  conflictFromDb: (r: DbRow): SchedulingConflict => ({
    id: String(r.id),
    rosterPeriodId: String(r.roster_period_id),
    severity: r.severity as SchedulingConflict['severity'],
    type: r.type as SchedulingConflict['type'],
    date: String(r.date),
    brandId: (r.brand_id as string | null) ?? null,
    processId: (r.process_id as string | null) ?? null,
    employeeId: (r.employee_id as string | null) ?? null,
    title: String(r.title),
    description: String(r.description),
    suggestedResolution: String(r.suggested_resolution),
    recommendedEmployeeIds: (r.recommended_employee_ids as string[]) ?? [],
    status: r.status as SchedulingConflict['status'],
    resolutionNote: (r.resolution_note as string | undefined) ?? undefined,
    resolvedAt: (r.resolved_at as string | undefined) ?? undefined,
    createdAt: String(r.created_at ?? ''),
  }),
  conflictToDb: (c: SchedulingConflict): DbRow => ({
    id: c.id,
    roster_period_id: c.rosterPeriodId,
    severity: c.severity,
    type: c.type,
    date: c.date,
    brand_id: c.brandId,
    process_id: c.processId,
    employee_id: c.employeeId,
    title: c.title,
    description: c.description,
    suggested_resolution: c.suggestedResolution,
    recommended_employee_ids: c.recommendedEmployeeIds,
    status: c.status,
    resolution_note: c.resolutionNote ?? null,
    resolved_at: c.resolvedAt ?? null,
  }),

  logFromDb: (r: DbRow): RosterChangeLog => ({
    id: String(r.id),
    timestamp: String(r.timestamp),
    actor: String(r.actor),
    action: String(r.action),
    details: String(r.details),
    affectedDate: (r.affected_date as string | undefined) ?? undefined,
    affectedEmployeeId: (r.affected_employee_id as string | undefined) ?? undefined,
    affectedBrandId: (r.affected_brand_id as string | undefined) ?? undefined,
  }),
  logToDb: (l: RosterChangeLog): DbRow => ({
    id: l.id,
    timestamp: l.timestamp,
    actor: l.actor,
    action: l.action,
    details: l.details,
    affected_date: l.affectedDate ?? null,
    affected_employee_id: l.affectedEmployeeId ?? null,
    affected_brand_id: l.affectedBrandId ?? null,
  }),
};

/**
 * Local persistent adapter backed by browser localStorage.
 * Keeps the exact data shape ready for Supabase PostgreSQL hydration.
 */
class LocalStorageDemoAdapter implements RosterPersistenceAdapter {
  mode: 'local_demo' = 'local_demo';

  async loadState(): Promise<RosterDatabaseState> {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as RosterDatabaseState;
        if (parsed && Array.isArray(parsed.employees) && Array.isArray(parsed.brands)) {
          return parsed;
        }
      }
    } catch {
      // Fallback to fresh seed if localStorage is unavailable or corrupted
    }
    const seed = createInitialDatabaseState();
    await this.saveState(seed);
    return seed;
  }

  async saveState(state: RosterDatabaseState): Promise<void> {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage quota issues gracefully
    }
  }

  async resetToSeed(): Promise<RosterDatabaseState> {
    const seed = createInitialDatabaseState();
    await this.saveState(seed);
    return seed;
  }
}

/**
 * Schema-aligned Supabase adapter covering all 14 PostgreSQL tables in 001_initial_schema.sql,
 * with localStorage cache fallback if remote tables are unseeded or unreachable.
 */
class SupabaseAdapter implements RosterPersistenceAdapter {
  mode: 'supabase' = 'supabase';
  private fallback = new LocalStorageDemoAdapter();

  async loadState(): Promise<RosterDatabaseState> {
    if (!supabase) return this.fallback.loadState();
    try {
      const [
        podsRes,
        empRes,
        brandRes,
        procRes,
        ebaRes,
        epaRes,
        bprRes,
        availRes,
        leavesRes,
        holRes,
        rpRes,
        raRes,
        confRes,
        logsRes,
      ] = await Promise.all([
        supabase.from('pods').select('*'),
        supabase.from('employees').select('*'),
        supabase.from('brands').select('*'),
        supabase.from('processes').select('*'),
        supabase.from('employee_brand_assignments').select('*'),
        supabase.from('employee_process_assignments').select('*'),
        supabase.from('brand_process_rules').select('*'),
        supabase.from('employee_availability').select('*'),
        supabase.from('leaves').select('*'),
        supabase.from('public_holidays').select('*'),
        supabase.from('roster_periods').select('*'),
        supabase.from('roster_assignments').select('*'),
        supabase.from('scheduling_conflicts').select('*'),
        supabase.from('roster_change_logs').select('*').order('timestamp', { ascending: false }).limit(100),
      ]);

      if (empRes.error || !empRes.data || empRes.data.length === 0) {
        return this.fallback.loadState();
      }
      const local = await this.fallback.loadState();
      return {
        ...local,
        pods: podsRes.data ? podsRes.data.map(dbMappers.podFromDb) : local.pods,
        employees: empRes.data.map(dbMappers.employeeFromDb),
        brands: brandRes.data ? brandRes.data.map(dbMappers.brandFromDb) : local.brands,
        processes: procRes.data ? procRes.data.map(dbMappers.processFromDb) : local.processes,
        employeeBrandAssignments: ebaRes.data
          ? ebaRes.data.map(dbMappers.ebaFromDb)
          : local.employeeBrandAssignments,
        employeeProcessAssignments: epaRes.data
          ? epaRes.data.map(dbMappers.epaFromDb)
          : local.employeeProcessAssignments,
        brandProcessRules: bprRes.data
          ? bprRes.data.map(dbMappers.bprFromDb)
          : local.brandProcessRules,
        availabilityOverrides: availRes.data
          ? availRes.data.map(dbMappers.availabilityFromDb)
          : local.availabilityOverrides,
        leaves: leavesRes.data ? leavesRes.data.map(dbMappers.leaveFromDb) : local.leaves,
        publicHolidays: holRes.data
          ? holRes.data.map(dbMappers.holidayFromDb)
          : local.publicHolidays,
        rosterPeriods: rpRes.data ? rpRes.data.map(dbMappers.periodFromDb) : local.rosterPeriods,
        rosterAssignments: raRes.data
          ? raRes.data.map(dbMappers.assignmentFromDb)
          : local.rosterAssignments,
        conflicts: confRes.data ? confRes.data.map(dbMappers.conflictFromDb) : local.conflicts,
        changeLogs: logsRes.data ? logsRes.data.map(dbMappers.logFromDb) : local.changeLogs,
      };
    } catch {
      return this.fallback.loadState();
    }
  }

  async saveState(state: RosterDatabaseState): Promise<void> {
    await this.fallback.saveState(state);
    if (!supabase) return;
    try {
      // Upsert master tables first to respect FK ordering (pods without circular lead, employees, then pod leads)
      await supabase.from('pods').upsert(state.pods.map((p) => ({ ...dbMappers.podToDb(p), lead_employee_id: null })));
      await supabase.from('employees').upsert(state.employees.map(dbMappers.employeeToDb));
      await supabase.from('pods').upsert(state.pods.map(dbMappers.podToDb));
      await Promise.all([
        supabase.from('brands').upsert(state.brands.map(dbMappers.brandToDb)),
        supabase.from('processes').upsert(state.processes.map(dbMappers.processToDb)),
        supabase.from('public_holidays').upsert(state.publicHolidays.map(dbMappers.holidayToDb)),
      ]);
      await Promise.all([
        supabase.from('employee_brand_assignments').upsert(state.employeeBrandAssignments.map(dbMappers.ebaToDb)),
        supabase.from('employee_process_assignments').upsert(state.employeeProcessAssignments.map(dbMappers.epaToDb)),
        supabase.from('brand_process_rules').upsert(state.brandProcessRules.map(dbMappers.bprToDb)),
        supabase.from('employee_availability').upsert(state.availabilityOverrides.map(dbMappers.availabilityToDb)),
        supabase.from('leaves').upsert(state.leaves.map(dbMappers.leaveToDb)),
        supabase.from('roster_periods').upsert(state.rosterPeriods.map(dbMappers.periodToDb)),
      ]);
      if (state.rosterAssignments.length > 0) {
        await supabase.from('roster_assignments').upsert(state.rosterAssignments.map(dbMappers.assignmentToDb));
      }
      if (state.conflicts.length > 0) {
        await supabase.from('scheduling_conflicts').upsert(state.conflicts.map(dbMappers.conflictToDb));
      }
      if (state.changeLogs.length > 0) {
        await supabase.from('roster_change_logs').upsert(state.changeLogs.slice(0, 50).map(dbMappers.logToDb));
      }
    } catch {
      // LocalStorage fallback already saved safely
    }
  }

  async resetToSeed(): Promise<RosterDatabaseState> {
    const seed = await this.fallback.resetToSeed();
    await this.saveState(seed);
    return seed;
  }
}

export const persistenceAdapter: RosterPersistenceAdapter = isSupabaseConfigured
  ? new SupabaseAdapter()
  : new LocalStorageDemoAdapter();
