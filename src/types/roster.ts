export type EmploymentStatus = 'active' | 'inactive' | 'on_notice';

export type OperatingCalendarType =
  | '365_DAYS'
  | 'DAILY_EXCL_HOLIDAYS'
  | 'MON_SAT_EXCL_HOLIDAYS';

export type LeaveType = 'planned' | 'casual' | 'sick' | 'comp_off' | 'emergency';
export type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

export type DayAssignmentStatus =
  | 'working'
  | 'weekly_off'
  | 'leave'
  | 'public_holiday'
  | 'comp_off'
  | 'unassigned';

export type ConflictSeverity = 'critical' | 'high' | 'medium' | 'low';

export type ConflictType =
  | 'no_available_employee'
  | 'insufficient_staffing'
  | 'assigned_on_leave'
  | 'assigned_on_weekly_off'
  | 'overlapping_incompatible'
  | 'multi_brand_gap'
  | 'rule_violation'
  | 'preference_violated';

export type ConflictStatus = 'open' | 'resolved' | 'acknowledged';

export interface Pod {
  id: string;
  name: string;
  description: string;
  leadEmployeeId: string | null;
  color: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Employee {
  id: string;
  employeeCode: string;
  fullName: string;
  email: string;
  phone: string;
  podId: string | null;
  designation: string;
  employmentStatus: EmploymentStatus;
  preferredWeeklyOff: number | null; // 0 = Sun, 1 = Mon, ..., 6 = Sat
  joiningDate: string; // YYYY-MM-DD
  publicHolidayAvailable: boolean;
  restrictedDaysOfWeek: number[]; // e.g. [0] if unavailable Sundays
  availabilityNotes: string;
  compOffBalance: number;
  createdAt: string;
  updatedAt: string;
}

export interface Brand {
  id: string;
  brandCode: string;
  name: string;
  description: string;
  podId: string | null;
  isActive: boolean;
  tier: 'enterprise' | 'growth' | 'standard';
  createdAt: string;
  updatedAt: string;
}

export interface Process {
  id: string;
  code: 'CS' | 'ACC' | 'RET' | 'NDR' | string;
  name: string;
  description: string;
  defaultCalendar: OperatingCalendarType;
  defaultMinStaffing: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface EmployeeBrandAssignment {
  id: string;
  employeeId: string;
  brandId: string;
  roleType: 'dedicated' | 'shared' | 'backup';
  createdAt: string;
}

export interface EmployeeProcessAssignment {
  id: string;
  employeeId: string;
  processId: string;
  brandId: string | null; // null = applies across employee's assigned brands; specific brandId = scoped to that brand
  createdAt: string;
}

export interface BrandProcessRule {
  id: string;
  brandId: string;
  processId: string;
  operatingCalendar: OperatingCalendarType;
  minDailyStaffing: number;
  dayOfWeekMinOverride: Partial<Record<number, number>>; // optional day-specific staffing (0-6)
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface LeaveRequest {
  id: string;
  employeeId: string;
  leaveType: LeaveType;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  status: LeaveStatus;
  reason: string;
  approvedBy: string | null;
  createdAt: string;
  updatedAt: string;
  version?: number;
}

export interface EmployeeAvailabilityOverride {
  id: string;
  employeeId: string;
  date: string; // YYYY-MM-DD
  status: 'unavailable' | 'available_override' | 'comp_off';
  reason: string;
  createdAt: string;
}

export interface PublicHoliday {
  id: string;
  date: string; // YYYY-MM-DD
  name: string;
  isNational: boolean;
  description: string;
  createdAt: string;
}

export interface BrandProcessAllocation {
  brandId: string;
  processId: string;
}

export interface RosterAssignment {
  id: string;
  rosterPeriodId: string;
  date: string; // YYYY-MM-DD
  employeeId: string;
  status: DayAssignmentStatus;
  allocations: BrandProcessAllocation[];
  isManualOverride: boolean;
  overrideReason?: string;
  updatedAt: string;
  version?: number;
}

export interface SchedulingConflict {
  id: string;
  rosterPeriodId: string;
  severity: ConflictSeverity;
  type: ConflictType;
  date: string; // YYYY-MM-DD
  brandId: string | null;
  processId: string | null;
  employeeId: string | null;
  title: string;
  description: string;
  suggestedResolution: string;
  recommendedEmployeeIds: string[];
  requiredStaffing?: number;
  availableStaffing?: number;
  gapReason?: string;
  status: ConflictStatus;
  resolutionNote?: string;
  resolvedAt?: string;
  createdAt: string;
  version?: number;
}

export interface RosterPeriod {
  id: string;
  month: number; // 1-12
  year: number;
  scope: 'company' | 'pod';
  podId: string | null;
  status: 'draft' | 'validated' | 'published';
  generatedAt: string;
  publishedAt: string | null;
  notes: string;
  version?: number;
}

export interface RosterChangeLog {
  id: string;
  timestamp: string;
  actor: string;
  action: string;
  details: string;
  affectedDate?: string;
  affectedEmployeeId?: string;
  affectedBrandId?: string;
}

export interface AppSettings {
  companyName: string;
  defaultMonth: number;
  defaultYear: number;
  maxConsecutiveWorkDays: number;
  prioritizePreferredWeeklyOff: boolean;
  autoRevalidateOnLeaveApproval: boolean;
  managerName: string;
  managerEmail: string;
}

export interface RosterDatabaseState {
  pods: Pod[];
  employees: Employee[];
  brands: Brand[];
  processes: Process[];
  employeeBrandAssignments: EmployeeBrandAssignment[];
  employeeProcessAssignments: EmployeeProcessAssignment[];
  brandProcessRules: BrandProcessRule[];
  leaves: LeaveRequest[];
  availabilityOverrides: EmployeeAvailabilityOverride[];
  publicHolidays: PublicHoliday[];
  rosterPeriods: RosterPeriod[];
  rosterAssignments: RosterAssignment[];
  conflicts: SchedulingConflict[];
  changeLogs: RosterChangeLog[];
  settings: AppSettings;
}

export interface DailyCoverageCell {
  date: string;
  brandId: string;
  processId: string;
  required: number;
  actual: number;
  assignedEmployeeIds: string[];
  isOperating: boolean;
  status: 'covered' | 'understaffed' | 'uncovered' | 'off_day';
}

export interface RosterGenerationSummary {
  rosterPeriod: RosterPeriod;
  assignments: RosterAssignment[];
  conflicts: SchedulingConflict[];
  coverageMatrix: DailyCoverageCell[];
  stats: {
    totalOperatingSlots: number;
    coveredSlots: number;
    coveragePercent: number;
    totalWorkDaysAssigned: number;
    totalWeeklyOffsAssigned: number;
    preferredOffHonoredCount: number;
    preferredOffTotalCount: number;
    criticalConflicts: number;
    highConflicts: number;
    mediumConflicts: number;
    lowConflicts: number;
  };
}
