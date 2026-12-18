import { z } from 'zod';

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

export const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
});

export const OperatingCalendarSchema = z.enum([
  '365_DAYS',
  'DAILY_EXCL_HOLIDAYS',
  'MON_SAT_EXCL_HOLIDAYS',
]);

export const EmployeeUpsertSchema = z.object({
  id: z.string().min(1).optional(),
  employeeCode: z.string().min(2).max(32),
  fullName: z.string().min(2).max(120),
  email: z.string().email(),
  phone: z.string().max(40).default(''),
  podId: z.string().min(1).nullable().default(null),
  designation: z.string().min(2).max(120),
  employmentStatus: z.enum(['active', 'inactive', 'on_notice']).default('active'),
  preferredWeeklyOff: z.number().int().min(0).max(6).nullable().default(null),
  joiningDate: z.string().regex(isoDateRegex, 'joiningDate must be YYYY-MM-DD'),
  publicHolidayAvailable: z.boolean().default(false),
  restrictedDaysOfWeek: z.array(z.number().int().min(0).max(6)).default([]),
  availabilityNotes: z.string().max(500).default(''),
  compOffBalance: z.number().int().min(0).default(0),
  brandAssignments: z
    .array(
      z.object({
        brandId: z.string().min(1),
        roleType: z.enum(['dedicated', 'shared', 'backup']),
      }),
    )
    .optional(),
  processAssignments: z
    .array(
      z.object({
        processId: z.string().min(1),
        brandId: z.string().min(1).nullable().default(null),
      }),
    )
    .optional(),
});

export const EmployeeStatusPatchSchema = z.object({
  employmentStatus: z.enum(['active', 'inactive', 'on_notice']),
});

export const BrandUpsertSchema = z.object({
  id: z.string().min(1).optional(),
  brandCode: z.string().min(2).max(32),
  name: z.string().min(2).max(120),
  description: z.string().max(500).default(''),
  podId: z.string().min(1).nullable().default(null),
  tier: z.enum(['enterprise', 'growth', 'standard']).default('standard'),
  isActive: z.boolean().default(true),
  employeeAssignments: z
    .array(
      z.object({
        employeeId: z.string().min(1),
        roleType: z.enum(['dedicated', 'shared', 'backup']),
      }),
    )
    .optional(),
  processAssignments: z
    .array(
      z.object({
        employeeId: z.string().min(1),
        processId: z.string().min(1),
      }),
    )
    .optional(),
});

export const BrandActivePatchSchema = z.object({
  isActive: z.boolean(),
});

export const ProcessUpsertSchema = z.object({
  id: z.string().min(1).optional(),
  code: z.string().min(2).max(16),
  name: z.string().min(2).max(120),
  description: z.string().max(500).default(''),
  defaultCalendar: OperatingCalendarSchema.default('MON_SAT_EXCL_HOLIDAYS'),
  defaultMinStaffing: z.number().int().min(1).max(50).default(1),
  isActive: z.boolean().default(true),
});

export const PodUpsertSchema = z.object({
  id: z.string().min(1).optional(),
  name: z.string().min(2).max(120),
  description: z.string().max(500).default(''),
  leadEmployeeId: z.string().min(1).nullable().default(null),
  color: z.string().min(4).max(20).default('#4f46e5'),
  isActive: z.boolean().default(true),
  memberEmployeeIds: z.array(z.string().min(1)).optional(),
});

export const WorkingRuleUpsertSchema = z.object({
  id: z.string().min(1).optional(),
  brandId: z.string().min(1),
  processId: z.string().min(1),
  operatingCalendar: OperatingCalendarSchema,
  minDailyStaffing: z.number().int().min(1).max(50),
  dayOfWeekMinOverride: z.record(z.string(), z.number().int().min(0).max(50)).default({}),
  isActive: z.boolean().default(true),
});

export const AvailabilityUpsertSchema = z.object({
  employeeId: z.string().min(1),
  date: z.string().regex(isoDateRegex),
  status: z.enum(['unavailable', 'available_override', 'comp_off']),
  reason: z.string().max(300).default(''),
});

export const LeaveCreateSchema = z
  .object({
    employeeId: z.string().min(1),
    leaveType: z.enum(['planned', 'casual', 'sick', 'comp_off', 'emergency']),
    startDate: z.string().regex(isoDateRegex),
    endDate: z.string().regex(isoDateRegex),
    reason: z.string().min(1).max(500),
  })
  .refine((d) => d.endDate >= d.startDate, {
    message: 'endDate must be on or after startDate',
    path: ['endDate'],
  });

export const LeaveApproveSchema = z.object({
  rosterPeriodId: z.string().min(1).nullable().optional(),
  expectedVersion: z.number().int().positive().optional(),
});

export const LeaveRejectSchema = z.object({
  reason: z.string().max(300).optional(),
  expectedVersion: z.number().int().positive().optional(),
});

export const HolidayCreateSchema = z.object({
  date: z.string().regex(isoDateRegex),
  name: z.string().min(2).max(120),
  isNational: z.boolean().default(true),
  description: z.string().max(400).default(''),
});

export const RosterGenerateSchema = z.object({
  month: z.number().int().min(1).max(12),
  year: z.number().int().min(2024).max(2040),
  scope: z.enum(['company', 'pod']).default('company'),
  podId: z.string().min(1).nullable().default(null),
});

export const RosterPublishSchema = z.object({
  expectedVersion: z.number().int().positive().optional(),
  allowOpenConflicts: z.boolean().default(false),
});

export const RosterCellPatchSchema = z.object({
  employeeId: z.string().min(1),
  date: z.string().regex(isoDateRegex),
  status: z.enum(['working', 'weekly_off', 'leave', 'public_holiday', 'comp_off', 'unassigned']),
  allocations: z
    .array(
      z.object({
        brandId: z.string().min(1),
        processId: z.string().min(1),
      }),
    )
    .default([]),
  overrideReason: z.string().max(300).default('Manual roster adjustment'),
  expectedPeriodVersion: z.number().int().positive().optional(),
});

export const ConflictResolveSchema = z.object({
  replacementEmployeeId: z.string().min(1),
  coverAllBrandProcesses: z.boolean().default(true),
  expectedPeriodVersion: z.number().int().positive().optional(),
});

export const ConflictAcknowledgeSchema = z.object({
  note: z.string().max(400).default('Acknowledged by manager'),
});

export const SettingsPatchSchema = z.object({
  companyName: z.string().min(2).max(150).optional(),
  defaultMonth: z.number().int().min(1).max(12).optional(),
  defaultYear: z.number().int().min(2024).max(2040).optional(),
  maxConsecutiveWorkDays: z.number().int().min(4).max(14).optional(),
  prioritizePreferredWeeklyOff: z.boolean().optional(),
  autoRevalidateOnLeaveApproval: z.boolean().optional(),
  managerName: z.string().min(2).max(120).optional(),
  managerEmail: z.string().email().optional(),
});
