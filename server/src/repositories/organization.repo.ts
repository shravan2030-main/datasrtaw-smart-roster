import type {
  Brand,
  Employee,
  EmployeeBrandAssignment,
  EmployeeProcessAssignment,
  Pod,
  Process,
} from '../../../src/types/roster';
import type { Queryable } from '../db/types';
import { toIsoDate, toIsoTimestamp, type DbRow } from './mappers';

export const mapPod = (r: DbRow): Pod => ({
  id: String(r.id),
  name: String(r.name),
  description: String(r.description ?? ''),
  leadEmployeeId: (r.lead_employee_id as string | null) ?? null,
  color: String(r.color ?? '#4f46e5'),
  isActive: Boolean(r.is_active),
  createdAt: toIsoTimestamp(r.created_at),
  updatedAt: toIsoTimestamp(r.updated_at),
});

export const mapEmployee = (r: DbRow): Employee => ({
  id: String(r.id),
  employeeCode: String(r.employee_code),
  fullName: String(r.full_name),
  email: String(r.email),
  phone: String(r.phone ?? ''),
  podId: (r.pod_id as string | null) ?? null,
  designation: String(r.designation),
  employmentStatus: r.employment_status as Employee['employmentStatus'],
  preferredWeeklyOff:
    r.preferred_weekly_off === null || r.preferred_weekly_off === undefined
      ? null
      : Number(r.preferred_weekly_off),
  joiningDate: toIsoDate(r.joining_date),
  publicHolidayAvailable: Boolean(r.public_holiday_available),
  restrictedDaysOfWeek: Array.isArray(r.restricted_days_of_week)
    ? r.restricted_days_of_week.map(Number)
    : [],
  availabilityNotes: String(r.availability_notes ?? ''),
  compOffBalance: Number(r.comp_off_balance ?? 0),
  createdAt: toIsoTimestamp(r.created_at),
  updatedAt: toIsoTimestamp(r.updated_at),
});

export const mapBrand = (r: DbRow): Brand => ({
  id: String(r.id),
  brandCode: String(r.brand_code),
  name: String(r.name),
  description: String(r.description ?? ''),
  podId: (r.pod_id as string | null) ?? null,
  tier: r.tier as Brand['tier'],
  isActive: Boolean(r.is_active),
  createdAt: toIsoTimestamp(r.created_at),
  updatedAt: toIsoTimestamp(r.updated_at),
});

export const mapProcess = (r: DbRow): Process => ({
  id: String(r.id),
  code: String(r.code),
  name: String(r.name),
  description: String(r.description ?? ''),
  defaultCalendar: r.default_calendar as Process['defaultCalendar'],
  defaultMinStaffing: Number(r.default_min_staffing),
  isActive: Boolean(r.is_active),
  createdAt: toIsoTimestamp(r.created_at),
  updatedAt: toIsoTimestamp(r.updated_at),
});

export const mapEba = (r: DbRow): EmployeeBrandAssignment => ({
  id: String(r.id),
  employeeId: String(r.employee_id),
  brandId: String(r.brand_id),
  roleType: r.role_type as EmployeeBrandAssignment['roleType'],
  createdAt: toIsoTimestamp(r.created_at),
});

export const mapEpa = (r: DbRow): EmployeeProcessAssignment => ({
  id: String(r.id),
  employeeId: String(r.employee_id),
  processId: String(r.process_id),
  brandId: (r.brand_id as string | null) ?? null,
  createdAt: toIsoTimestamp(r.created_at),
});

export const organizationRepo = {
  async listPods(db: Queryable): Promise<Pod[]> {
    const res = await db.query<DbRow>('SELECT * FROM pods ORDER BY id ASC');
    return res.rows.map(mapPod);
  },

  async findPodById(db: Queryable, id: string): Promise<Pod | null> {
    const res = await db.query<DbRow>('SELECT * FROM pods WHERE id = $1', [id]);
    return res.rows[0] ? mapPod(res.rows[0]) : null;
  },

  async upsertPod(
    db: Queryable,
    pod: Omit<Pod, 'createdAt' | 'updatedAt'>,
  ): Promise<Pod> {
    const res = await db.query<DbRow>(
      `INSERT INTO pods (id, name, description, lead_employee_id, color, is_active)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         description = EXCLUDED.description,
         lead_employee_id = EXCLUDED.lead_employee_id,
         color = EXCLUDED.color,
         is_active = EXCLUDED.is_active
       RETURNING *`,
      [pod.id, pod.name, pod.description, pod.leadEmployeeId, pod.color, pod.isActive],
    );
    return mapPod(res.rows[0]);
  },

  async syncPodMembers(db: Queryable, podId: string, memberIds: string[]): Promise<void> {
    await db.query('UPDATE employees SET pod_id = NULL WHERE pod_id = $1', [podId]);
    if (memberIds.length > 0) {
      await db.query('UPDATE employees SET pod_id = $1 WHERE id = ANY($2::text[])', [
        podId,
        memberIds,
      ]);
    }
  },

  async listEmployees(db: Queryable): Promise<Employee[]> {
    const res = await db.query<DbRow>('SELECT * FROM employees ORDER BY employee_code ASC');
    return res.rows.map(mapEmployee);
  },

  async findEmployeeById(db: Queryable, id: string): Promise<Employee | null> {
    const res = await db.query<DbRow>('SELECT * FROM employees WHERE id = $1', [id]);
    return res.rows[0] ? mapEmployee(res.rows[0]) : null;
  },

  async upsertEmployee(
    db: Queryable,
    emp: Omit<Employee, 'createdAt' | 'updatedAt'>,
  ): Promise<Employee> {
    const res = await db.query<DbRow>(
      `INSERT INTO employees (
         id, employee_code, full_name, email, phone, pod_id, designation,
         employment_status, preferred_weekly_off, joining_date,
         public_holiday_available, restricted_days_of_week, availability_notes, comp_off_balance
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       ON CONFLICT (id) DO UPDATE SET
         employee_code = EXCLUDED.employee_code,
         full_name = EXCLUDED.full_name,
         email = EXCLUDED.email,
         phone = EXCLUDED.phone,
         pod_id = EXCLUDED.pod_id,
         designation = EXCLUDED.designation,
         employment_status = EXCLUDED.employment_status,
         preferred_weekly_off = EXCLUDED.preferred_weekly_off,
         joining_date = EXCLUDED.joining_date,
         public_holiday_available = EXCLUDED.public_holiday_available,
         restricted_days_of_week = EXCLUDED.restricted_days_of_week,
         availability_notes = EXCLUDED.availability_notes,
         comp_off_balance = EXCLUDED.comp_off_balance
       RETURNING *`,
      [
        emp.id,
        emp.employeeCode,
        emp.fullName,
        emp.email,
        emp.phone,
        emp.podId,
        emp.designation,
        emp.employmentStatus,
        emp.preferredWeeklyOff,
        emp.joiningDate,
        emp.publicHolidayAvailable,
        emp.restrictedDaysOfWeek,
        emp.availabilityNotes,
        emp.compOffBalance,
      ],
    );
    return mapEmployee(res.rows[0]);
  },

  async updateEmployeeStatus(
    db: Queryable,
    id: string,
    status: Employee['employmentStatus'],
  ): Promise<Employee | null> {
    const res = await db.query<DbRow>(
      'UPDATE employees SET employment_status = $2 WHERE id = $1 RETURNING *',
      [id, status],
    );
    return res.rows[0] ? mapEmployee(res.rows[0]) : null;
  },

  async listBrands(db: Queryable): Promise<Brand[]> {
    const res = await db.query<DbRow>('SELECT * FROM brands ORDER BY brand_code ASC');
    return res.rows.map(mapBrand);
  },

  async findBrandById(db: Queryable, id: string): Promise<Brand | null> {
    const res = await db.query<DbRow>('SELECT * FROM brands WHERE id = $1', [id]);
    return res.rows[0] ? mapBrand(res.rows[0]) : null;
  },

  async upsertBrand(db: Queryable, brand: Omit<Brand, 'createdAt' | 'updatedAt'>): Promise<Brand> {
    const res = await db.query<DbRow>(
      `INSERT INTO brands (id, brand_code, name, description, pod_id, tier, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO UPDATE SET
         brand_code = EXCLUDED.brand_code,
         name = EXCLUDED.name,
         description = EXCLUDED.description,
         pod_id = EXCLUDED.pod_id,
         tier = EXCLUDED.tier,
         is_active = EXCLUDED.is_active
       RETURNING *`,
      [
        brand.id,
        brand.brandCode,
        brand.name,
        brand.description,
        brand.podId,
        brand.tier,
        brand.isActive,
      ],
    );
    return mapBrand(res.rows[0]);
  },

  async listProcesses(db: Queryable): Promise<Process[]> {
    const res = await db.query<DbRow>('SELECT * FROM processes ORDER BY id ASC');
    return res.rows.map(mapProcess);
  },

  async upsertProcess(
    db: Queryable,
    proc: Omit<Process, 'createdAt' | 'updatedAt'>,
  ): Promise<Process> {
    const res = await db.query<DbRow>(
      `INSERT INTO processes (id, code, name, description, default_calendar, default_min_staffing, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (id) DO UPDATE SET
         code = EXCLUDED.code,
         name = EXCLUDED.name,
         description = EXCLUDED.description,
         default_calendar = EXCLUDED.default_calendar,
         default_min_staffing = EXCLUDED.default_min_staffing,
         is_active = EXCLUDED.is_active
       RETURNING *`,
      [
        proc.id,
        proc.code,
        proc.name,
        proc.description,
        proc.defaultCalendar,
        proc.defaultMinStaffing,
        proc.isActive,
      ],
    );
    return mapProcess(res.rows[0]);
  },

  async listBrandAssignments(db: Queryable): Promise<EmployeeBrandAssignment[]> {
    const res = await db.query<DbRow>('SELECT * FROM employee_brand_assignments ORDER BY id ASC');
    return res.rows.map(mapEba);
  },

  async listProcessAssignments(db: Queryable): Promise<EmployeeProcessAssignment[]> {
    const res = await db.query<DbRow>('SELECT * FROM employee_process_assignments ORDER BY id ASC');
    return res.rows.map(mapEpa);
  },

  async replaceEmployeeAssignments(
    db: Queryable,
    employeeId: string,
    brandAssignments?: Array<{ brandId: string; roleType: 'dedicated' | 'shared' | 'backup' }>,
    processAssignments?: Array<{ processId: string; brandId: string | null }>,
  ): Promise<void> {
    if (brandAssignments) {
      await db.query('DELETE FROM employee_brand_assignments WHERE employee_id = $1', [employeeId]);
      for (let i = 0; i < brandAssignments.length; i++) {
        const ba = brandAssignments[i];
        await db.query(
          `INSERT INTO employee_brand_assignments (id, employee_id, brand_id, role_type)
           VALUES ($1, $2, $3, $4)`,
          [`eba-${employeeId}-${ba.brandId}-${i}`, employeeId, ba.brandId, ba.roleType],
        );
      }
    }
    if (processAssignments) {
      await db.query('DELETE FROM employee_process_assignments WHERE employee_id = $1', [
        employeeId,
      ]);
      for (let i = 0; i < processAssignments.length; i++) {
        const pa = processAssignments[i];
        await db.query(
          `INSERT INTO employee_process_assignments (id, employee_id, process_id, brand_id)
           VALUES ($1, $2, $3, $4)`,
          [
            `epa-${employeeId}-${pa.processId}-${pa.brandId ?? 'all'}-${i}`,
            employeeId,
            pa.processId,
            pa.brandId,
          ],
        );
      }
    }
  },

  async replaceBrandAssignments(
    db: Queryable,
    brandId: string,
    employeeAssignments?: Array<{ employeeId: string; roleType: 'dedicated' | 'shared' | 'backup' }>,
    processAssignments?: Array<{ employeeId: string; processId: string }>,
  ): Promise<void> {
    if (employeeAssignments) {
      await db.query('DELETE FROM employee_brand_assignments WHERE brand_id = $1', [brandId]);
      for (let i = 0; i < employeeAssignments.length; i++) {
        const ea = employeeAssignments[i];
        await db.query(
          `INSERT INTO employee_brand_assignments (id, employee_id, brand_id, role_type)
           VALUES ($1, $2, $3, $4)`,
          [`eba-${ea.employeeId}-${brandId}-${i}`, ea.employeeId, brandId, ea.roleType],
        );
      }
    }
    if (processAssignments) {
      await db.query('DELETE FROM employee_process_assignments WHERE brand_id = $1', [brandId]);
      for (let i = 0; i < processAssignments.length; i++) {
        const pa = processAssignments[i];
        await db.query(
          `INSERT INTO employee_process_assignments (id, employee_id, process_id, brand_id)
           VALUES ($1, $2, $3, $4)`,
          [
            `epa-${pa.employeeId}-${pa.processId}-${brandId}-${i}`,
            pa.employeeId,
            pa.processId,
            brandId,
          ],
        );
      }
    }
  },
};
