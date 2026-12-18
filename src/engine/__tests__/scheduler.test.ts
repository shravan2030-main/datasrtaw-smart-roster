import { describe, expect, it } from 'vitest';
import {
  approveLeaveAndRevalidate,
  generateMonthlyRoster,
  getDayOfWeek,
  resolveConflictWithReplacement,
  validateRosterPeriod,
} from '../index';
import { createInitialDatabaseState } from '../../data/seedData';
import type { RosterDatabaseState } from '../../types/roster';

const TS = '2026-12-01T00:00:00.000Z';

function createMinimalState(overrides: Partial<RosterDatabaseState> = {}): RosterDatabaseState {
  const base = createInitialDatabaseState();
  return {
    ...base,
    pods: [
      {
        id: 'pod-1',
        name: 'Pod One',
        description: 'Test pod',
        leadEmployeeId: 'emp-1',
        color: '#4f46e5',
        isActive: true,
        createdAt: TS,
        updatedAt: TS,
      },
    ],
    processes: [
      {
        id: 'proc-cs',
        code: 'CS',
        name: 'Customer Support',
        description: 'CS',
        defaultCalendar: '365_DAYS',
        defaultMinStaffing: 1,
        isActive: true,
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'proc-acc',
        code: 'ACC',
        name: 'Abandoned Cart',
        description: 'ACC',
        defaultCalendar: 'DAILY_EXCL_HOLIDAYS',
        defaultMinStaffing: 1,
        isActive: true,
        createdAt: TS,
        updatedAt: TS,
      },
      {
        id: 'proc-ndr',
        code: 'NDR',
        name: 'Non-Delivery Report',
        description: 'NDR',
        defaultCalendar: 'MON_SAT_EXCL_HOLIDAYS',
        defaultMinStaffing: 1,
        isActive: true,
        createdAt: TS,
        updatedAt: TS,
      },
    ],
    employees: [],
    brands: [],
    employeeBrandAssignments: [],
    employeeProcessAssignments: [],
    brandProcessRules: [],
    leaves: [],
    availabilityOverrides: [],
    publicHolidays: [
      {
        id: 'hol-xmas',
        date: '2026-12-25',
        name: 'Christmas Day',
        isNational: true,
        description: 'Holiday',
        createdAt: TS,
      },
    ],
    rosterPeriods: [],
    rosterAssignments: [],
    conflicts: [],
    changeLogs: [],
    ...overrides,
  };
}

describe('DataStraw Scheduling Engine — Core Scenarios', () => {
  it('1. Schedules a single-resource brand with an available employee cleanly', () => {
    const state = createMinimalState({
      employees: [
        {
          id: 'emp-1',
          employeeCode: 'DS-001',
          fullName: 'Rahul Sharma',
          email: 'rahul@test.io',
          phone: '99999',
          podId: 'pod-1',
          designation: 'Specialist',
          employmentStatus: 'active',
          preferredWeeklyOff: 0,
          joiningDate: '2025-01-01',
          publicHolidayAvailable: false,
          restrictedDaysOfWeek: [],
          availabilityNotes: '',
          compOffBalance: 0,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      brands: [
        {
          id: 'brand-a',
          brandCode: 'BRD-A',
          name: 'Brand A',
          description: 'Single owner',
          podId: 'pod-1',
          tier: 'standard',
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      employeeBrandAssignments: [
        { id: 'eba-1', employeeId: 'emp-1', brandId: 'brand-a', roleType: 'dedicated', createdAt: TS },
      ],
      employeeProcessAssignments: [
        { id: 'epa-1', employeeId: 'emp-1', processId: 'proc-cs', brandId: null, createdAt: TS },
        { id: 'epa-2', employeeId: 'emp-1', processId: 'proc-ndr', brandId: null, createdAt: TS },
      ],
      brandProcessRules: [
        {
          id: 'bpr-1',
          brandId: 'brand-a',
          processId: 'proc-cs',
          operatingCalendar: 'MON_SAT_EXCL_HOLIDAYS',
          minDailyStaffing: 1,
          dayOfWeekMinOverride: {},
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'bpr-2',
          brandId: 'brand-a',
          processId: 'proc-ndr',
          operatingCalendar: 'MON_SAT_EXCL_HOLIDAYS',
          minDailyStaffing: 1,
          dayOfWeekMinOverride: {},
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
    });

    const res = generateMonthlyRoster({ month: 12, year: 2026, scope: 'company', podId: null, state });
    expect(res.stats.coveragePercent).toBe(100);
    expect(res.conflicts).toHaveLength(0);

    // Check Monday Dec 7 (working) and Sunday Dec 6 (weekly_off)
    const dec7 = res.assignments.find((a) => a.employeeId === 'emp-1' && a.date === '2026-12-07');
    expect(dec7?.status).toBe('working');
    expect(dec7?.allocations).toHaveLength(2);
  });

  it('2. Flags critical conflict for single-resource brand when employee is on approved leave', () => {
    const state = createMinimalState({
      employees: [
        {
          id: 'emp-1',
          employeeCode: 'DS-001',
          fullName: 'Arjun Kapoor',
          email: 'arjun@test.io',
          phone: '99999',
          podId: 'pod-1',
          designation: 'Specialist',
          employmentStatus: 'active',
          preferredWeeklyOff: 0,
          joiningDate: '2025-01-01',
          publicHolidayAvailable: false,
          restrictedDaysOfWeek: [],
          availabilityNotes: '',
          compOffBalance: 0,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      brands: [
        {
          id: 'brand-a',
          brandCode: 'BRD-A',
          name: 'Brand A',
          description: '',
          podId: 'pod-1',
          tier: 'standard',
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      employeeBrandAssignments: [
        { id: 'eba-1', employeeId: 'emp-1', brandId: 'brand-a', roleType: 'dedicated', createdAt: TS },
      ],
      employeeProcessAssignments: [
        { id: 'epa-1', employeeId: 'emp-1', processId: 'proc-cs', brandId: null, createdAt: TS },
      ],
      brandProcessRules: [
        {
          id: 'bpr-1',
          brandId: 'brand-a',
          processId: 'proc-cs',
          operatingCalendar: 'MON_SAT_EXCL_HOLIDAYS',
          minDailyStaffing: 1,
          dayOfWeekMinOverride: {},
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      leaves: [
        {
          id: 'lv-1',
          employeeId: 'emp-1',
          leaveType: 'planned',
          startDate: '2026-12-10',
          endDate: '2026-12-11',
          status: 'approved',
          reason: 'Family event',
          approvedBy: 'Manager',
          createdAt: TS,
          updatedAt: TS,
        },
      ],
    });

    const res = generateMonthlyRoster({ month: 12, year: 2026, scope: 'company', podId: null, state });
    const dec10Assignment = res.assignments.find((a) => a.date === '2026-12-10');
    expect(dec10Assignment?.status).toBe('leave');

    const gapConflicts = res.conflicts.filter(
      (c) => c.type === 'no_available_employee' && (c.date === '2026-12-10' || c.date === '2026-12-11'),
    );
    expect(gapConflicts).toHaveLength(2);
    expect(gapConflicts[0].severity).toBe('critical');
    expect(gapConflicts[0].description).toContain('Arjun Kapoor');
  });

  it('3. Maintains coverage on a multi-resource brand when one employee is unavailable', () => {
    const state = createMinimalState({
      employees: [
        {
          id: 'emp-1',
          employeeCode: 'DS-001',
          fullName: 'Meera',
          email: 'meera@test.io',
          phone: '1',
          podId: 'pod-1',
          designation: 'CS',
          employmentStatus: 'active',
          preferredWeeklyOff: 2,
          joiningDate: '2025-01-01',
          publicHolidayAvailable: true,
          restrictedDaysOfWeek: [],
          availabilityNotes: '',
          compOffBalance: 0,
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'emp-2',
          employeeCode: 'DS-002',
          fullName: 'Kabir',
          email: 'kabir@test.io',
          phone: '2',
          podId: 'pod-1',
          designation: 'CS',
          employmentStatus: 'active',
          preferredWeeklyOff: 4,
          joiningDate: '2025-01-01',
          publicHolidayAvailable: true,
          restrictedDaysOfWeek: [],
          availabilityNotes: '',
          compOffBalance: 0,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      brands: [
        {
          id: 'brand-m',
          brandCode: 'BRD-M',
          name: 'MultiBrand',
          description: '',
          podId: 'pod-1',
          tier: 'enterprise',
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      employeeBrandAssignments: [
        { id: 'eba-1', employeeId: 'emp-1', brandId: 'brand-m', roleType: 'shared', createdAt: TS },
        { id: 'eba-2', employeeId: 'emp-2', brandId: 'brand-m', roleType: 'shared', createdAt: TS },
      ],
      employeeProcessAssignments: [
        { id: 'epa-1', employeeId: 'emp-1', processId: 'proc-cs', brandId: 'brand-m', createdAt: TS },
        { id: 'epa-2', employeeId: 'emp-2', processId: 'proc-cs', brandId: 'brand-m', createdAt: TS },
      ],
      brandProcessRules: [
        {
          id: 'bpr-1',
          brandId: 'brand-m',
          processId: 'proc-cs',
          operatingCalendar: '365_DAYS',
          minDailyStaffing: 1,
          dayOfWeekMinOverride: {},
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      leaves: [
        {
          id: 'lv-1',
          employeeId: 'emp-1',
          leaveType: 'casual',
          startDate: '2026-12-14',
          endDate: '2026-12-15',
          status: 'approved',
          reason: 'Leave',
          approvedBy: 'Mgr',
          createdAt: TS,
          updatedAt: TS,
        },
      ],
    });

    const res = generateMonthlyRoster({ month: 12, year: 2026, scope: 'company', podId: null, state });
    expect(res.stats.coveragePercent).toBe(100);
    expect(res.conflicts.filter((c) => c.severity === 'critical' || c.severity === 'high')).toHaveLength(0);
    // On Dec 14, Kabir covers MultiBrand CS
    const kabirDec14 = res.assignments.find((a) => a.employeeId === 'emp-2' && a.date === '2026-12-14');
    expect(kabirDec14?.status).toBe('working');
    expect(kabirDec14?.allocations.some((al) => al.brandId === 'brand-m' && al.processId === 'proc-cs')).toBe(true);
  });

  it('4. Schedules a process requiring two employees simultaneously', () => {
    const state = createMinimalState({
      employees: [
        {
          id: 'emp-1',
          employeeCode: 'DS-001',
          fullName: 'Agent 1',
          email: 'a1@test.io',
          phone: '1',
          podId: 'pod-1',
          designation: 'CS',
          employmentStatus: 'active',
          preferredWeeklyOff: 0,
          joiningDate: '2025-01-01',
          publicHolidayAvailable: true,
          restrictedDaysOfWeek: [],
          availabilityNotes: '',
          compOffBalance: 0,
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'emp-2',
          employeeCode: 'DS-002',
          fullName: 'Agent 2',
          email: 'a2@test.io',
          phone: '2',
          podId: 'pod-1',
          designation: 'CS',
          employmentStatus: 'active',
          preferredWeeklyOff: 0,
          joiningDate: '2025-01-01',
          publicHolidayAvailable: true,
          restrictedDaysOfWeek: [],
          availabilityNotes: '',
          compOffBalance: 0,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      brands: [
        {
          id: 'brand-2x',
          brandCode: 'BRD-2X',
          name: 'TwoSeat Brand',
          description: '',
          podId: 'pod-1',
          tier: 'enterprise',
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      employeeBrandAssignments: [
        { id: 'eba-1', employeeId: 'emp-1', brandId: 'brand-2x', roleType: 'shared', createdAt: TS },
        { id: 'eba-2', employeeId: 'emp-2', brandId: 'brand-2x', roleType: 'shared', createdAt: TS },
      ],
      employeeProcessAssignments: [
        { id: 'epa-1', employeeId: 'emp-1', processId: 'proc-cs', brandId: 'brand-2x', createdAt: TS },
        { id: 'epa-2', employeeId: 'emp-2', processId: 'proc-cs', brandId: 'brand-2x', createdAt: TS },
      ],
      brandProcessRules: [
        {
          id: 'bpr-1',
          brandId: 'brand-2x',
          processId: 'proc-cs',
          operatingCalendar: 'MON_SAT_EXCL_HOLIDAYS',
          minDailyStaffing: 2,
          dayOfWeekMinOverride: {},
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
    });

    const res = generateMonthlyRoster({ month: 12, year: 2026, scope: 'company', podId: null, state });
    expect(res.stats.coveragePercent).toBe(100);
    const dec7Cell = res.coverageMatrix.find((c) => c.date === '2026-12-07' && c.brandId === 'brand-2x');
    expect(dec7Cell?.required).toBe(2);
    expect(dec7Cell?.actual).toBe(2);
  });

  it('5. Schedules a Sunday operating process (365-day & Daily Excl Holidays) while keeping Mon-Sat off', () => {
    const state = createMinimalState({
      employees: [
        {
          id: 'emp-1',
          employeeCode: 'DS-001',
          fullName: 'Sunday Worker',
          email: 'sw@test.io',
          phone: '1',
          podId: 'pod-1',
          designation: 'CS',
          employmentStatus: 'active',
          preferredWeeklyOff: 2, // Tuesday off so Sunday is covered
          joiningDate: '2025-01-01',
          publicHolidayAvailable: true,
          restrictedDaysOfWeek: [],
          availabilityNotes: '',
          compOffBalance: 0,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      brands: [
        {
          id: 'brand-cal',
          brandCode: 'BRD-CAL',
          name: 'Calendar Brand',
          description: '',
          podId: 'pod-1',
          tier: 'standard',
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      employeeBrandAssignments: [
        { id: 'eba-1', employeeId: 'emp-1', brandId: 'brand-cal', roleType: 'dedicated', createdAt: TS },
      ],
      employeeProcessAssignments: [
        { id: 'epa-1', employeeId: 'emp-1', processId: 'proc-cs', brandId: null, createdAt: TS },
        { id: 'epa-2', employeeId: 'emp-1', processId: 'proc-acc', brandId: null, createdAt: TS },
        { id: 'epa-3', employeeId: 'emp-1', processId: 'proc-ndr', brandId: null, createdAt: TS },
      ],
      brandProcessRules: [
        {
          id: 'bpr-cs',
          brandId: 'brand-cal',
          processId: 'proc-cs',
          operatingCalendar: '365_DAYS',
          minDailyStaffing: 1,
          dayOfWeekMinOverride: {},
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'bpr-acc',
          brandId: 'brand-cal',
          processId: 'proc-acc',
          operatingCalendar: 'DAILY_EXCL_HOLIDAYS',
          minDailyStaffing: 1,
          dayOfWeekMinOverride: {},
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'bpr-ndr',
          brandId: 'brand-cal',
          processId: 'proc-ndr',
          operatingCalendar: 'MON_SAT_EXCL_HOLIDAYS',
          minDailyStaffing: 1,
          dayOfWeekMinOverride: {},
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
    });

    const res = generateMonthlyRoster({ month: 12, year: 2026, scope: 'company', podId: null, state });
    expect(getDayOfWeek('2026-12-06')).toBe(0);
    const sunCs = res.coverageMatrix.find((c) => c.date === '2026-12-06' && c.processId === 'proc-cs');
    const sunAcc = res.coverageMatrix.find((c) => c.date === '2026-12-06' && c.processId === 'proc-acc');
    const sunNdr = res.coverageMatrix.find((c) => c.date === '2026-12-06' && c.processId === 'proc-ndr');
    expect(sunCs?.isOperating).toBe(true);
    expect(sunCs?.actual).toBe(1);
    expect(sunAcc?.isOperating).toBe(true);
    expect(sunNdr?.isOperating).toBe(false);
  });

  it('6. Excludes public holidays for DAILY_EXCL_HOLIDAYS and MON_SAT_EXCL_HOLIDAYS while running 365_DAYS', () => {
    const state = createMinimalState({
      employees: [
        {
          id: 'emp-1',
          employeeCode: 'DS-001',
          fullName: 'Holiday Worker',
          email: 'hw@test.io',
          phone: '1',
          podId: 'pod-1',
          designation: 'CS',
          employmentStatus: 'active',
          preferredWeeklyOff: 2,
          joiningDate: '2025-01-01',
          publicHolidayAvailable: true,
          restrictedDaysOfWeek: [],
          availabilityNotes: '',
          compOffBalance: 0,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      brands: [
        {
          id: 'brand-cal',
          brandCode: 'BRD-CAL',
          name: 'Calendar Brand',
          description: '',
          podId: 'pod-1',
          tier: 'standard',
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      employeeBrandAssignments: [
        { id: 'eba-1', employeeId: 'emp-1', brandId: 'brand-cal', roleType: 'dedicated', createdAt: TS },
      ],
      employeeProcessAssignments: [
        { id: 'epa-1', employeeId: 'emp-1', processId: 'proc-cs', brandId: null, createdAt: TS },
        { id: 'epa-2', employeeId: 'emp-1', processId: 'proc-acc', brandId: null, createdAt: TS },
        { id: 'epa-3', employeeId: 'emp-1', processId: 'proc-ndr', brandId: null, createdAt: TS },
      ],
      brandProcessRules: [
        {
          id: 'bpr-cs',
          brandId: 'brand-cal',
          processId: 'proc-cs',
          operatingCalendar: '365_DAYS',
          minDailyStaffing: 1,
          dayOfWeekMinOverride: {},
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'bpr-acc',
          brandId: 'brand-cal',
          processId: 'proc-acc',
          operatingCalendar: 'DAILY_EXCL_HOLIDAYS',
          minDailyStaffing: 1,
          dayOfWeekMinOverride: {},
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'bpr-ndr',
          brandId: 'brand-cal',
          processId: 'proc-ndr',
          operatingCalendar: 'MON_SAT_EXCL_HOLIDAYS',
          minDailyStaffing: 1,
          dayOfWeekMinOverride: {},
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
    });

    const res = generateMonthlyRoster({ month: 12, year: 2026, scope: 'company', podId: null, state });
    const holCs = res.coverageMatrix.find((c) => c.date === '2026-12-25' && c.processId === 'proc-cs');
    const holAcc = res.coverageMatrix.find((c) => c.date === '2026-12-25' && c.processId === 'proc-acc');
    const holNdr = res.coverageMatrix.find((c) => c.date === '2026-12-25' && c.processId === 'proc-ndr');
    expect(holCs?.isOperating).toBe(true);
    expect(holCs?.actual).toBe(1);
    expect(holAcc?.isOperating).toBe(false);
    expect(holNdr?.isOperating).toBe(false);
  });

  it('7. Handles an employee assigned to multiple brands and flags cascading multi-brand gap on leave', () => {
    const state = createMinimalState({
      employees: [
        {
          id: 'emp-neha',
          employeeCode: 'DS-011',
          fullName: 'Neha Gupta',
          email: 'neha@test.io',
          phone: '1',
          podId: 'pod-1',
          designation: 'Multi-Brand Owner',
          employmentStatus: 'active',
          preferredWeeklyOff: 0,
          joiningDate: '2025-01-01',
          publicHolidayAvailable: false,
          restrictedDaysOfWeek: [],
          availabilityNotes: '',
          compOffBalance: 0,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      brands: [
        {
          id: 'brand-1',
          brandCode: 'BRD-1',
          name: 'Saffron & Silk',
          description: '',
          podId: 'pod-1',
          tier: 'standard',
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'brand-2',
          brandCode: 'BRD-2',
          name: 'SoleStride',
          description: '',
          podId: 'pod-1',
          tier: 'standard',
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      employeeBrandAssignments: [
        { id: 'eba-1', employeeId: 'emp-neha', brandId: 'brand-1', roleType: 'dedicated', createdAt: TS },
        { id: 'eba-2', employeeId: 'emp-neha', brandId: 'brand-2', roleType: 'dedicated', createdAt: TS },
      ],
      employeeProcessAssignments: [
        { id: 'epa-1', employeeId: 'emp-neha', processId: 'proc-cs', brandId: null, createdAt: TS },
      ],
      brandProcessRules: [
        {
          id: 'bpr-1',
          brandId: 'brand-1',
          processId: 'proc-cs',
          operatingCalendar: 'MON_SAT_EXCL_HOLIDAYS',
          minDailyStaffing: 1,
          dayOfWeekMinOverride: {},
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'bpr-2',
          brandId: 'brand-2',
          processId: 'proc-cs',
          operatingCalendar: 'MON_SAT_EXCL_HOLIDAYS',
          minDailyStaffing: 1,
          dayOfWeekMinOverride: {},
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      leaves: [
        {
          id: 'lv-neha',
          employeeId: 'emp-neha',
          leaveType: 'casual',
          startDate: '2026-12-18',
          endDate: '2026-12-18',
          status: 'approved',
          reason: 'Appointment',
          approvedBy: 'Mgr',
          createdAt: TS,
          updatedAt: TS,
        },
      ],
    });

    const res = generateMonthlyRoster({ month: 12, year: 2026, scope: 'company', podId: null, state });
    // On normal day Dec 17, Neha covers both brands
    const dec17 = res.assignments.find((a) => a.employeeId === 'emp-neha' && a.date === '2026-12-17');
    expect(dec17?.allocations).toHaveLength(2);

    // On Dec 18, multi_brand_gap conflict is explicitly reported
    const multiGap = res.conflicts.find((c) => c.type === 'multi_brand_gap' && c.date === '2026-12-18');
    expect(multiGap).toBeDefined();
    expect(multiGap?.description).toContain('Saffron & Silk');
    expect(multiGap?.description).toContain('SoleStride');
  });

  it('8. Prioritizes mandatory client coverage over preferred weekly off when peers conflict', () => {
    const state = createMinimalState({
      employees: [
        {
          id: 'emp-1',
          employeeCode: 'DS-001',
          fullName: 'Peer One',
          email: 'p1@test.io',
          phone: '1',
          podId: 'pod-1',
          designation: 'CS',
          employmentStatus: 'active',
          preferredWeeklyOff: 2, // Both want Tuesday off!
          joiningDate: '2025-01-01',
          publicHolidayAvailable: true,
          restrictedDaysOfWeek: [],
          availabilityNotes: '',
          compOffBalance: 0,
          createdAt: TS,
          updatedAt: TS,
        },
        {
          id: 'emp-2',
          employeeCode: 'DS-002',
          fullName: 'Peer Two',
          email: 'p2@test.io',
          phone: '2',
          podId: 'pod-1',
          designation: 'CS',
          employmentStatus: 'active',
          preferredWeeklyOff: 2, // Both want Tuesday off!
          joiningDate: '2025-01-01',
          publicHolidayAvailable: true,
          restrictedDaysOfWeek: [],
          availabilityNotes: '',
          compOffBalance: 0,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      brands: [
        {
          id: 'brand-1',
          brandCode: 'BRD-1',
          name: 'Brand 1',
          description: '',
          podId: 'pod-1',
          tier: 'standard',
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      employeeBrandAssignments: [
        { id: 'eba-1', employeeId: 'emp-1', brandId: 'brand-1', roleType: 'shared', createdAt: TS },
        { id: 'eba-2', employeeId: 'emp-2', brandId: 'brand-1', roleType: 'shared', createdAt: TS },
      ],
      employeeProcessAssignments: [
        { id: 'epa-1', employeeId: 'emp-1', processId: 'proc-cs', brandId: null, createdAt: TS },
        { id: 'epa-2', employeeId: 'emp-2', processId: 'proc-cs', brandId: null, createdAt: TS },
      ],
      brandProcessRules: [
        {
          id: 'bpr-1',
          brandId: 'brand-1',
          processId: 'proc-cs',
          operatingCalendar: '365_DAYS',
          minDailyStaffing: 1,
          dayOfWeekMinOverride: {},
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
    });

    const res = generateMonthlyRoster({ month: 12, year: 2026, scope: 'company', podId: null, state });
    // Coverage remains 100% because Peer Two's Tuesday preference is shifted to another safe day!
    expect(res.stats.coveragePercent).toBe(100);
    const prefNotes = res.conflicts.filter((c) => c.type === 'preference_violated');
    expect(prefNotes.length).toBeGreaterThan(0);
    // Verify both employees got weekly offs
    const emp1Offs = res.assignments.filter((a) => a.employeeId === 'emp-1' && a.status === 'weekly_off');
    const emp2Offs = res.assignments.filter((a) => a.employeeId === 'emp-2' && a.status === 'weekly_off');
    expect(emp1Offs.length).toBeGreaterThanOrEqual(4);
    expect(emp2Offs.length).toBeGreaterThanOrEqual(4);
  });

  it('9. Detects a process with insufficient staffing (requires 2, only 1 assigned)', () => {
    const state = createMinimalState({
      employees: [
        {
          id: 'emp-1',
          employeeCode: 'DS-001',
          fullName: 'Sole Agent',
          email: 'sole@test.io',
          phone: '1',
          podId: 'pod-1',
          designation: 'ACC',
          employmentStatus: 'active',
          preferredWeeklyOff: 0,
          joiningDate: '2025-01-01',
          publicHolidayAvailable: false,
          restrictedDaysOfWeek: [],
          availabilityNotes: '',
          compOffBalance: 0,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      brands: [
        {
          id: 'brand-1',
          brandCode: 'BRD-1',
          name: 'PeakFuel',
          description: '',
          podId: 'pod-1',
          tier: 'enterprise',
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      employeeBrandAssignments: [
        { id: 'eba-1', employeeId: 'emp-1', brandId: 'brand-1', roleType: 'shared', createdAt: TS },
      ],
      employeeProcessAssignments: [
        { id: 'epa-1', employeeId: 'emp-1', processId: 'proc-acc', brandId: null, createdAt: TS },
      ],
      brandProcessRules: [
        {
          id: 'bpr-1',
          brandId: 'brand-1',
          processId: 'proc-acc',
          operatingCalendar: 'MON_SAT_EXCL_HOLIDAYS',
          minDailyStaffing: 2,
          dayOfWeekMinOverride: {},
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
    });

    const res = generateMonthlyRoster({ month: 12, year: 2026, scope: 'company', podId: null, state });
    const understaffed = res.conflicts.filter((c) => c.type === 'insufficient_staffing');
    expect(understaffed.length).toBeGreaterThan(0);
    expect(understaffed[0].severity).toBe('high');
    expect(understaffed[0].title).toContain('Understaffed (1/2)');
  });

  it('10. Handles post-generation leave approval for Rahul / Brand A without overwriting unrelated schedules, then resolves via backup', () => {
    const initialState = createInitialDatabaseState();
    const gen = generateMonthlyRoster({
      month: 12,
      year: 2026,
      scope: 'company',
      podId: null,
      state: initialState,
    });

    const stateWithRoster: RosterDatabaseState = {
      ...initialState,
      rosterPeriods: [gen.rosterPeriod],
      rosterAssignments: gen.assignments,
      conflicts: gen.conflicts,
    };

    // Before approving Rahul's leave (lv-005: Dec 22-23), AuraSkin Botanics (brand-01) has 0 open conflicts
    const auraConflictsBefore = gen.conflicts.filter(
      (c) => c.brandId === 'brand-01' && (c.date === '2026-12-22' || c.date === '2026-12-23'),
    );
    expect(auraConflictsBefore).toHaveLength(0);

    // Snapshot an unrelated employee's assignment (e.g. Aarav Mehta emp-001 on Dec 22)
    const aaravBefore = stateWithRoster.rosterAssignments.find(
      (a) => a.employeeId === 'emp-001' && a.date === '2026-12-22',
    );

    // Step 1: Approve Rahul's pending leave lv-005
    const impact = approveLeaveAndRevalidate({
      leaveId: 'lv-005',
      approvedBy: 'Operations Manager',
      rosterPeriodId: gen.rosterPeriod.id,
      state: stateWithRoster,
    });

    expect(impact.impactedDates).toEqual(['2026-12-22', '2026-12-23']);
    // Unrelated employee schedule is untouched
    const aaravAfter = impact.updatedState.rosterAssignments.find(
      (a) => a.employeeId === 'emp-001' && a.date === '2026-12-22',
    );
    expect(aaravAfter).toEqual(aaravBefore);

    // Step 2: Revalidation flags AuraSkin Botanics (CS, ACC, NDR) on Dec 22 and Dec 23 = 6 critical conflicts
    const auraConflictsAfter = impact.newConflicts.filter((c) => c.brandId === 'brand-01');
    expect(auraConflictsAfter).toHaveLength(6);
    expect(auraConflictsAfter[0].severity).toBe('critical');
    expect(auraConflictsAfter[0].recommendedEmployeeIds.length).toBeGreaterThan(0);

    // Step 3: Resolve Dec 22 & Dec 23 using recommended replacement employee
    const firstConflict = auraConflictsAfter.find((c) => c.date === '2026-12-22')!;
    const recommendedId = firstConflict.recommendedEmployeeIds[0];

    const resolvedDec22State = resolveConflictWithReplacement({
      conflictId: firstConflict.id,
      replacementEmployeeId: recommendedId,
      coverAllProcessesForBrandOnDate: true,
      actor: 'Operations Manager',
      state: impact.updatedState,
    });

    const dec22Remaining = resolvedDec22State.conflicts.filter(
      (c) => c.brandId === 'brand-01' && c.date === '2026-12-22' && c.status === 'open',
    );
    expect(dec22Remaining).toHaveLength(0);

    // Verify independent validator confirms Dec 22 AuraSkin coverage is now clean
    const reval = validateRosterPeriod({
      rosterPeriod: gen.rosterPeriod,
      assignments: resolvedDec22State.rosterAssignments,
      state: resolvedDec22State,
    });
    expect(reval.conflicts.filter((c) => c.brandId === 'brand-01' && c.date === '2026-12-22')).toHaveLength(0);
  });

  it('11. Validates seed dataset integrity (32 employees, 15 brands, 80/20 split, 4 pods, 4 processes, valid FKs)', () => {
    const state = createInitialDatabaseState();
    expect(state.employees).toHaveLength(32);
    expect(state.brands).toHaveLength(15);
    expect(state.pods).toHaveLength(4);
    expect(state.processes).toHaveLength(4);

    const empIds = new Set(state.employees.map((e) => e.id));
    const brandIds = new Set(state.brands.map((b) => b.id));
    const procIds = new Set(state.processes.map((p) => p.id));
    const podIds = new Set(state.pods.map((p) => p.id));

    for (const e of state.employees) {
      if (e.podId) expect(podIds.has(e.podId)).toBe(true);
    }
    for (const p of state.pods) {
      if (p.leadEmployeeId) expect(empIds.has(p.leadEmployeeId)).toBe(true);
    }
    for (const ba of state.employeeBrandAssignments) {
      expect(empIds.has(ba.employeeId)).toBe(true);
      expect(brandIds.has(ba.brandId)).toBe(true);
    }
    for (const pa of state.employeeProcessAssignments) {
      expect(empIds.has(pa.employeeId)).toBe(true);
      expect(procIds.has(pa.processId)).toBe(true);
      if (pa.brandId) expect(brandIds.has(pa.brandId)).toBe(true);
    }

    let singleResource = 0;
    let multiResource = 0;
    for (const b of state.brands) {
      const primaryCount = state.employeeBrandAssignments.filter(
        (ba) => ba.brandId === b.id && ba.roleType !== 'backup',
      ).length;
      if (primaryCount === 1) singleResource++;
      else multiResource++;
    }
    expect(singleResource).toBe(12);
    expect(multiResource).toBe(3);
  });

  it('12. Enforces consecutive-workday limit, prevents duplicate assignments, and avoids double-counting multi-brand employees on Dec 2026', () => {
    const state = createInitialDatabaseState();
    const gen = generateMonthlyRoster({
      month: 12,
      year: 2026,
      scope: 'company',
      podId: null,
      state,
    });

    // Zero duplicate (period, employee, date) rows
    const keys = new Set(gen.assignments.map((a) => `${a.rosterPeriodId}:${a.employeeId}:${a.date}`));
    expect(keys.size).toBe(gen.assignments.length);

    // Zero employees working on approved leave
    for (const lv of state.leaves.filter((l) => l.status === 'approved')) {
      const bad = gen.assignments.filter(
        (a) => a.employeeId === lv.employeeId && a.date >= lv.startDate && a.date <= lv.endDate && a.status === 'working',
      );
      expect(bad).toHaveLength(0);
    }

    // Zero consecutive-workday rule violations across all 32 employees
    expect(gen.conflicts.filter((c) => c.severity === 'medium')).toHaveLength(0);

    // Multi-brand employee Neha (emp-011) is a single RosterAssignment on Dec 7 while covering both brands
    const nehaDec7All = gen.assignments.filter(
      (a) => a.employeeId === 'emp-011' && a.date === '2026-12-07',
    );
    expect(nehaDec7All).toHaveLength(1);
    expect(nehaDec7All[0].allocations).toHaveLength(4);
  });

  it('13. Preserves acknowledged conflict status across revalidations and catches manual leave override conflicts', () => {
    const state = createInitialDatabaseState();
    const gen = generateMonthlyRoster({
      month: 12,
      year: 2026,
      scope: 'company',
      podId: null,
      state,
    });

    const target = gen.conflicts.find((c) => c.status === 'open')!;
    const ackedList = gen.conflicts.map((c) =>
      c.id === target.id ? { ...c, status: 'acknowledged' as const, resolutionNote: 'Accepted risk' } : c,
    );

    // Force an invalid manual edit on Arjun (emp-010) on his approved leave Dec 19
    const modifiedAssignments = gen.assignments.map((a) =>
      a.employeeId === 'emp-010' && a.date === '2026-12-19'
        ? { ...a, status: 'working' as const, isManualOverride: true }
        : a,
    );

    const reval = validateRosterPeriod({
      rosterPeriod: gen.rosterPeriod,
      assignments: modifiedAssignments,
      state,
      previousConflicts: ackedList,
    });

    const preserved = reval.conflicts.find((c) => c.id === target.id);
    expect(preserved?.status).toBe('acknowledged');
    expect(preserved?.resolutionNote).toBe('Accepted risk');

    const leaveCollision = reval.conflicts.find(
      (c) => c.type === 'assigned_on_leave' && c.employeeId === 'emp-010' && c.date === '2026-12-19',
    );
    expect(leaveCollision).toBeDefined();
    expect(leaveCollision?.severity).toBe('critical');
  });

  it('14. Enforces cross-month consecutive-workday validation across November->December and December->January boundaries', () => {
    const state = createMinimalState({
      employees: [
        {
          id: 'emp-1',
          employeeCode: 'DS-001',
          fullName: 'Boundary Worker',
          email: 'bw@test.io',
          phone: '1',
          podId: 'pod-1',
          designation: 'CS',
          employmentStatus: 'active',
          preferredWeeklyOff: 0,
          joiningDate: '2025-01-01',
          publicHolidayAvailable: true,
          restrictedDaysOfWeek: [],
          availabilityNotes: '',
          compOffBalance: 0,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      brands: [
        {
          id: 'brand-1',
          brandCode: 'BRD-1',
          name: 'Brand 1',
          description: '',
          podId: 'pod-1',
          tier: 'standard',
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
      employeeBrandAssignments: [
        { id: 'eba-1', employeeId: 'emp-1', brandId: 'brand-1', roleType: 'dedicated', createdAt: TS },
      ],
      employeeProcessAssignments: [
        { id: 'epa-1', employeeId: 'emp-1', processId: 'proc-cs', brandId: null, createdAt: TS },
      ],
      brandProcessRules: [
        {
          id: 'bpr-1',
          brandId: 'brand-1',
          processId: 'proc-cs',
          operatingCalendar: '365_DAYS',
          minDailyStaffing: 1,
          dayOfWeekMinOverride: {},
          isActive: true,
          createdAt: TS,
          updatedAt: TS,
        },
      ],
    });

    // Prior period: Nov 2026 where emp-1 worked Nov 26, 27, 28, 29, 30 (5 trailing workdays!)
    const novPeriod = {
      id: 'rp-2026-11-company',
      month: 11,
      year: 2026,
      scope: 'company' as const,
      podId: null,
      status: 'validated' as const,
      generatedAt: TS,
      publishedAt: null,
      notes: '',
    };
    const novAssignments = ['2026-11-26', '2026-11-27', '2026-11-28', '2026-11-29', '2026-11-30'].map(
      (date) => ({
        id: `ra-nov-${date}`,
        rosterPeriodId: novPeriod.id,
        date,
        employeeId: 'emp-1',
        status: 'working' as const,
        allocations: [{ brandId: 'brand-1', processId: 'proc-cs' }],
        isManualOverride: false,
        updatedAt: TS,
      }),
    );

    const stateWithNov: RosterDatabaseState = {
      ...state,
      rosterPeriods: [novPeriod],
      rosterAssignments: novAssignments,
    };

    // Scheduler sees 5 trailing Nov workdays and places Week 0 off early (Dec 2) so streak stays <= 6
    const decGen = generateMonthlyRoster({
      month: 12,
      year: 2026,
      scope: 'company',
      podId: null,
      state: stateWithNov,
    });
    expect(decGen.conflicts.filter((c) => c.severity === 'medium')).toHaveLength(0);

    // If someone manually forces Dec 1 and Dec 2 to 'working' (5 Nov + 2 Dec = 7 consecutive!), validator catches Dec 2!
    const forcedDec = decGen.assignments.map((a) =>
      a.date === '2026-12-01' || a.date === '2026-12-02' ? { ...a, status: 'working' as const } : a,
    );
    const crossReval = validateRosterPeriod({
      rosterPeriod: decGen.rosterPeriod,
      assignments: forcedDec,
      state: stateWithNov,
    });
    const dec2Boundary = crossReval.conflicts.find(
      (c) => c.date === '2026-12-02' && c.type === 'rule_violation',
    );
    expect(dec2Boundary).toBeDefined();
    expect(dec2Boundary?.description).toContain('7 consecutive working days');
  });

  it('15. Populates actionable conflict metadata (requiredStaffing, availableStaffing, gapReason)', () => {
    const state = createInitialDatabaseState();
    const gen = generateMonthlyRoster({
      month: 12,
      year: 2026,
      scope: 'company',
      podId: null,
      state,
    });
    const peakFuelUnder = gen.conflicts.find(
      (c) => c.brandId === 'brand-13' && c.processId === 'proc-acc' && c.type === 'insufficient_staffing',
    );
    expect(peakFuelUnder).toBeDefined();
    expect(peakFuelUnder?.requiredStaffing).toBe(2);
    expect(peakFuelUnder?.availableStaffing).toBe(1);
    expect(peakFuelUnder?.gapReason).toBeTruthy();
  });
});
