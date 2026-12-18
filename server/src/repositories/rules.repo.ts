import type {
  AppSettings,
  BrandProcessRule,
  EmployeeAvailabilityOverride,
  LeaveRequest,
  PublicHoliday,
} from '../../../src/types/roster';
import type { Queryable } from '../db/types';
import { toIsoDate, toIsoTimestamp, type DbRow } from './mappers';

export interface LeaveRecordWithVersion extends LeaveRequest {
  version: number;
}

export const mapRule = (r: DbRow): BrandProcessRule => ({
  id: String(r.id),
  brandId: String(r.brand_id),
  processId: String(r.process_id),
  operatingCalendar: r.operating_calendar as BrandProcessRule['operatingCalendar'],
  minDailyStaffing: Number(r.min_daily_staffing),
  dayOfWeekMinOverride:
    (r.day_of_week_min_override as BrandProcessRule['dayOfWeekMinOverride']) ?? {},
  isActive: Boolean(r.is_active),
  createdAt: toIsoTimestamp(r.created_at),
  updatedAt: toIsoTimestamp(r.updated_at),
});

export const mapAvailability = (r: DbRow): EmployeeAvailabilityOverride => ({
  id: String(r.id),
  employeeId: String(r.employee_id),
  date: toIsoDate(r.date),
  status: r.status as EmployeeAvailabilityOverride['status'],
  reason: String(r.reason ?? ''),
  createdAt: toIsoTimestamp(r.created_at),
});

export const mapLeave = (r: DbRow): LeaveRecordWithVersion => ({
  id: String(r.id),
  employeeId: String(r.employee_id),
  leaveType: r.leave_type as LeaveRequest['leaveType'],
  startDate: toIsoDate(r.start_date),
  endDate: toIsoDate(r.end_date),
  status: r.status as LeaveRequest['status'],
  reason: String(r.reason ?? ''),
  approvedBy: (r.approved_by as string | null) ?? null,
  createdAt: toIsoTimestamp(r.created_at),
  updatedAt: toIsoTimestamp(r.updated_at),
  version: Number(r.version ?? 1),
});

export const mapHoliday = (r: DbRow): PublicHoliday => ({
  id: String(r.id),
  date: toIsoDate(r.date),
  name: String(r.name),
  isNational: Boolean(r.is_national),
  description: String(r.description ?? ''),
  createdAt: toIsoTimestamp(r.created_at),
});

export const mapSettings = (r: DbRow): AppSettings => ({
  companyName: String(r.company_name),
  defaultMonth: Number(r.default_month),
  defaultYear: Number(r.default_year),
  maxConsecutiveWorkDays: Number(r.max_consecutive_work_days),
  prioritizePreferredWeeklyOff: Boolean(r.prioritize_preferred_weekly_off),
  autoRevalidateOnLeaveApproval: Boolean(r.auto_revalidate_on_leave_approval),
  managerName: String(r.manager_name),
  managerEmail: String(r.manager_email),
});

export const rulesRepo = {
  async listRules(db: Queryable): Promise<BrandProcessRule[]> {
    const res = await db.query<DbRow>('SELECT * FROM brand_process_rules ORDER BY id ASC');
    return res.rows.map(mapRule);
  },

  async upsertRule(
    db: Queryable,
    rule: Omit<BrandProcessRule, 'createdAt' | 'updatedAt'>,
  ): Promise<BrandProcessRule> {
    const res = await db.query<DbRow>(
      `INSERT INTO brand_process_rules (
         id, brand_id, process_id, operating_calendar, min_daily_staffing, day_of_week_min_override, is_active
       )
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
       ON CONFLICT (brand_id, process_id) DO UPDATE SET
         operating_calendar = EXCLUDED.operating_calendar,
         min_daily_staffing = EXCLUDED.min_daily_staffing,
         day_of_week_min_override = EXCLUDED.day_of_week_min_override,
         is_active = EXCLUDED.is_active
       RETURNING *`,
      [
        rule.id,
        rule.brandId,
        rule.processId,
        rule.operatingCalendar,
        rule.minDailyStaffing,
        JSON.stringify(rule.dayOfWeekMinOverride ?? {}),
        rule.isActive,
      ],
    );
    return mapRule(res.rows[0]);
  },

  async deleteRule(db: Queryable, id: string): Promise<boolean> {
    const res = await db.query('DELETE FROM brand_process_rules WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  },

  async listAvailability(db: Queryable): Promise<EmployeeAvailabilityOverride[]> {
    const res = await db.query<DbRow>('SELECT * FROM employee_availability ORDER BY date ASC');
    return res.rows.map(mapAvailability);
  },

  async findAvailabilityById(
    db: Queryable,
    id: string,
  ): Promise<EmployeeAvailabilityOverride | null> {
    const res = await db.query<DbRow>('SELECT * FROM employee_availability WHERE id = $1', [id]);
    return res.rows[0] ? mapAvailability(res.rows[0]) : null;
  },

  async upsertAvailability(
    db: Queryable,
    ov: Omit<EmployeeAvailabilityOverride, 'createdAt'>,
  ): Promise<EmployeeAvailabilityOverride> {
    const res = await db.query<DbRow>(
      `INSERT INTO employee_availability (id, employee_id, date, status, reason)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (employee_id, date) DO UPDATE SET
         status = EXCLUDED.status,
         reason = EXCLUDED.reason
       RETURNING *`,
      [ov.id, ov.employeeId, ov.date, ov.status, ov.reason],
    );
    return mapAvailability(res.rows[0]);
  },

  async deleteAvailability(db: Queryable, id: string): Promise<boolean> {
    const res = await db.query('DELETE FROM employee_availability WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  },

  async listLeaves(db: Queryable): Promise<LeaveRecordWithVersion[]> {
    const res = await db.query<DbRow>('SELECT * FROM leaves ORDER BY start_date ASC');
    return res.rows.map(mapLeave);
  },

  async findLeaveForUpdate(db: Queryable, id: string): Promise<LeaveRecordWithVersion | null> {
    const res = await db.query<DbRow>('SELECT * FROM leaves WHERE id = $1 FOR UPDATE', [id]);
    return res.rows[0] ? mapLeave(res.rows[0]) : null;
  },

  async createLeave(
    db: Queryable,
    lv: Omit<LeaveRequest, 'createdAt' | 'updatedAt'>,
  ): Promise<LeaveRecordWithVersion> {
    const res = await db.query<DbRow>(
      `INSERT INTO leaves (id, employee_id, leave_type, start_date, end_date, status, reason, approved_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [lv.id, lv.employeeId, lv.leaveType, lv.startDate, lv.endDate, lv.status, lv.reason, lv.approvedBy],
    );
    return mapLeave(res.rows[0]);
  },

  async updateLeaveStatus(
    db: Queryable,
    id: string,
    status: LeaveRequest['status'],
    approvedBy: string | null,
    expectedVersion?: number,
  ): Promise<LeaveRecordWithVersion | null> {
    const sql =
      expectedVersion !== undefined
        ? `UPDATE leaves SET status = $2, approved_by = $3, version = version + 1
           WHERE id = $1 AND version = $4 RETURNING *`
        : `UPDATE leaves SET status = $2, approved_by = $3, version = version + 1
           WHERE id = $1 RETURNING *`;
    const params = expectedVersion !== undefined ? [id, status, approvedBy, expectedVersion] : [id, status, approvedBy];
    const res = await db.query<DbRow>(sql, params);
    return res.rows[0] ? mapLeave(res.rows[0]) : null;
  },

  async listHolidays(db: Queryable): Promise<PublicHoliday[]> {
    const res = await db.query<DbRow>('SELECT * FROM public_holidays ORDER BY date ASC');
    return res.rows.map(mapHoliday);
  },

  async createHoliday(db: Queryable, h: Omit<PublicHoliday, 'createdAt'>): Promise<PublicHoliday> {
    const res = await db.query<DbRow>(
      `INSERT INTO public_holidays (id, date, name, is_national, description)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (date) DO UPDATE SET
         name = EXCLUDED.name,
         is_national = EXCLUDED.is_national,
         description = EXCLUDED.description
       RETURNING *`,
      [h.id, h.date, h.name, h.isNational, h.description],
    );
    return mapHoliday(res.rows[0]);
  },

  async deleteHoliday(db: Queryable, id: string): Promise<boolean> {
    const res = await db.query('DELETE FROM public_holidays WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  },

  async getSettings(db: Queryable): Promise<AppSettings> {
    const res = await db.query<DbRow>("SELECT * FROM app_settings WHERE id = 'default'");
    if (!res.rows[0]) {
      const inserted = await db.query<DbRow>(
        "INSERT INTO app_settings (id) VALUES ('default') ON CONFLICT (id) DO UPDATE SET id = 'default' RETURNING *",
      );
      return mapSettings(inserted.rows[0]);
    }
    return mapSettings(res.rows[0]);
  },

  async updateSettings(db: Queryable, patch: Partial<AppSettings>): Promise<AppSettings> {
    const current = await this.getSettings(db);
    const merged: AppSettings = { ...current, ...patch };
    const res = await db.query<DbRow>(
      `UPDATE app_settings SET
         company_name = $1,
         default_month = $2,
         default_year = $3,
         max_consecutive_work_days = $4,
         prioritize_preferred_weekly_off = $5,
         auto_revalidate_on_leave_approval = $6,
         manager_name = $7,
         manager_email = $8
       WHERE id = 'default'
       RETURNING *`,
      [
        merged.companyName,
        merged.defaultMonth,
        merged.defaultYear,
        merged.maxConsecutiveWorkDays,
        merged.prioritizePreferredWeeklyOff,
        merged.autoRevalidateOnLeaveApproval,
        merged.managerName,
        merged.managerEmail,
      ],
    );
    return mapSettings(res.rows[0]);
  },
};
