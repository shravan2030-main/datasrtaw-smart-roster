import type {
  Brand,
  DailyCoverageCell,
  Employee,
  EmployeeAvailabilityOverride,
  EmployeeBrandAssignment,
  EmployeeProcessAssignment,
  LeaveRequest,
  Process,
  PublicHoliday,
  RosterAssignment,
  RosterDatabaseState,
  RosterPeriod,
  SchedulingConflict,
} from '../types/roster';
import {
  buildHolidayMap,
  getDayOfWeek,
  getMonthDates,
  getRequiredStaffing,
  getWeekdayLong,
  isBrandProcessOperating,
  isDateInRange,
} from './dateUtils';

export interface EligibilityIndex {
  brandAssignmentsByEmp: Map<string, EmployeeBrandAssignment[]>;
  brandAssignmentsByBrand: Map<string, EmployeeBrandAssignment[]>;
  processAssignmentsByEmp: Map<string, EmployeeProcessAssignment[]>;
}

export function buildEligibilityIndex(
  brandAssignments: EmployeeBrandAssignment[],
  processAssignments: EmployeeProcessAssignment[],
): EligibilityIndex {
  const brandAssignmentsByEmp = new Map<string, EmployeeBrandAssignment[]>();
  const brandAssignmentsByBrand = new Map<string, EmployeeBrandAssignment[]>();
  const processAssignmentsByEmp = new Map<string, EmployeeProcessAssignment[]>();

  for (const ba of brandAssignments) {
    const empList = brandAssignmentsByEmp.get(ba.employeeId) ?? [];
    empList.push(ba);
    brandAssignmentsByEmp.set(ba.employeeId, empList);

    const brandList = brandAssignmentsByBrand.get(ba.brandId) ?? [];
    brandList.push(ba);
    brandAssignmentsByBrand.set(ba.brandId, brandList);
  }

  for (const pa of processAssignments) {
    const list = processAssignmentsByEmp.get(pa.employeeId) ?? [];
    list.push(pa);
    processAssignmentsByEmp.set(pa.employeeId, list);
  }

  return { brandAssignmentsByEmp, brandAssignmentsByBrand, processAssignmentsByEmp };
}

export function isEmployeeAssignedToBrand(
  index: EligibilityIndex,
  employeeId: string,
  brandId: string,
): EmployeeBrandAssignment | undefined {
  return (index.brandAssignmentsByEmp.get(employeeId) ?? []).find((b) => b.brandId === brandId);
}

export function isEmployeeQualifiedForProcess(
  index: EligibilityIndex,
  employeeId: string,
  processId: string,
  brandId: string | null,
): boolean {
  const list = index.processAssignmentsByEmp.get(employeeId) ?? [];
  return list.some(
    (p) => p.processId === processId && (p.brandId === null || (brandId !== null && p.brandId === brandId)),
  );
}

export function isEmployeeEligibleForBrandProcess(
  index: EligibilityIndex,
  employee: Employee,
  brandId: string,
  processId: string,
): boolean {
  if (employee.employmentStatus === 'inactive') return false;
  const brandLink = isEmployeeAssignedToBrand(index, employee.id, brandId);
  if (!brandLink) return false;
  return isEmployeeQualifiedForProcess(index, employee.id, processId, brandId);
}

export function getApprovedLeaveOnDate(
  leaves: LeaveRequest[],
  employeeId: string,
  dateStr: string,
): LeaveRequest | undefined {
  return leaves.find(
    (l) =>
      l.employeeId === employeeId &&
      l.status === 'approved' &&
      isDateInRange(dateStr, l.startDate, l.endDate),
  );
}

export function getAvailabilityOverrideOnDate(
  overrides: EmployeeAvailabilityOverride[],
  employeeId: string,
  dateStr: string,
): EmployeeAvailabilityOverride | undefined {
  return overrides.find((o) => o.employeeId === employeeId && o.date === dateStr);
}

export function isEmployeeHardUnavailable(
  employee: Employee,
  dateStr: string,
  isPublicHoliday: boolean,
  leaves: LeaveRequest[],
  overrides: EmployeeAvailabilityOverride[],
): { unavailable: boolean; reasonStatus: 'leave' | 'comp_off' | 'public_holiday' | 'restricted' | null; reasonText: string } {
  if (employee.employmentStatus === 'inactive') {
    return { unavailable: true, reasonStatus: 'restricted', reasonText: 'Employee is inactive' };
  }

  const leave = getApprovedLeaveOnDate(leaves, employee.id, dateStr);
  if (leave) {
    return {
      unavailable: true,
      reasonStatus: leave.leaveType === 'comp_off' ? 'comp_off' : 'leave',
      reasonText: `On approved ${leave.leaveType.replace('_', '-')} (${leave.startDate} to ${leave.endDate}): ${leave.reason}`,
    };
  }

  const ov = getAvailabilityOverrideOnDate(overrides, employee.id, dateStr);
  if (ov) {
    if (ov.status === 'unavailable') {
      return { unavailable: true, reasonStatus: 'restricted', reasonText: `Marked unavailable: ${ov.reason}` };
    }
    if (ov.status === 'comp_off') {
      return { unavailable: true, reasonStatus: 'comp_off', reasonText: `Scheduled comp-off: ${ov.reason}` };
    }
    if (ov.status === 'available_override') {
      return { unavailable: false, reasonStatus: null, reasonText: '' };
    }
  }

  const dow = getDayOfWeek(dateStr);
  if (employee.restrictedDaysOfWeek.includes(dow)) {
    return {
      unavailable: true,
      reasonStatus: 'restricted',
      reasonText: `Unavailable on ${getWeekdayLong(dow)}s per individual availability restriction`,
    };
  }

  if (isPublicHoliday && !employee.publicHolidayAvailable) {
    return {
      unavailable: true,
      reasonStatus: 'public_holiday',
      reasonText: 'Unavailable on public holidays per employee availability profile',
    };
  }

  return { unavailable: false, reasonStatus: null, reasonText: '' };
}

/**
 * Ranks eligible replacement candidates for a coverage gap on a specific date/brand/process.
 */
export function recommendReplacementEmployees(params: {
  dateStr: string;
  brand: Brand;
  process: Process;
  employees: Employee[];
  assignmentsOnDate: Map<string, RosterAssignment>;
  leaves: LeaveRequest[];
  overrides: EmployeeAvailabilityOverride[];
  holidayMap: Map<string, PublicHoliday>;
  index: EligibilityIndex;
  excludeEmployeeIds?: Set<string>;
}): Employee[] {
  const {
    dateStr,
    brand,
    process,
    employees,
    assignmentsOnDate,
    leaves,
    overrides,
    holidayMap,
    index,
    excludeEmployeeIds,
  } = params;

  const isHoliday = holidayMap.has(dateStr);

  const scored = employees
    .filter((emp) => {
      if (emp.employmentStatus === 'inactive') return false;
      if (excludeEmployeeIds?.has(emp.id)) return false;

      // Must be qualified for the process (globally or on this brand)
      if (!isEmployeeQualifiedForProcess(index, emp.id, process.id, brand.id)) return false;

      // Cannot be on approved leave, restricted day, or holiday unavailable
      const unavail = isEmployeeHardUnavailable(emp, dateStr, isHoliday, leaves, overrides);
      if (unavail.unavailable) return false;

      // Check current assignment status on date
      const existing = assignmentsOnDate.get(emp.id);
      if (existing && (existing.status === 'leave' || existing.status === 'comp_off')) {
        return false;
      }
      // Also verify they aren't already covering this exact brand+process
      if (existing?.allocations.some((a) => a.brandId === brand.id && a.processId === process.id)) {
        return false;
      }
      return true;
    })
    .map((emp) => {
      const existing = assignmentsOnDate.get(emp.id);
      let score = 0;
      if (isEmployeeAssignedToBrand(index, emp.id, brand.id)) score += 100;
      if (emp.podId === brand.podId) score += 50;
      if (existing?.status === 'working' && existing.allocations.length === 0) score += 40; // Standby floater
      if (existing?.status === 'working') score += Math.max(0, 20 - existing.allocations.length * 6);
      if (existing?.status === 'weekly_off') score -= 30; // Prefer non-off employees first
      return { emp, score };
    })
    .sort((a, b) => b.score - a.score || a.emp.employeeCode.localeCompare(b.emp.employeeCode));

  return scored.slice(0, 4).map((s) => s.emp);
}

export interface ValidationResult {
  conflicts: SchedulingConflict[];
  coverageMatrix: DailyCoverageCell[];
}

/**
 * Independent, deterministic Roster Validator & Conflict Detector.
 * Can be called after initial generation, after manual edits, or after post-generation leave approval.
 */
export function validateRosterPeriod(params: {
  rosterPeriod: RosterPeriod;
  assignments: RosterAssignment[];
  state: RosterDatabaseState;
  preferenceOverrides?: Array<{ employeeId: string; date: string; preferredDay: number }>;
  previousConflicts?: SchedulingConflict[];
}): ValidationResult {
  const {
    rosterPeriod,
    assignments,
    state,
    preferenceOverrides = [],
    previousConflicts = [],
  } = params;
  const dates = getMonthDates(rosterPeriod.year, rosterPeriod.month);
  const holidayMap = buildHolidayMap(state.publicHolidays);
  const holidayDates = new Set(holidayMap.keys());
  const index = buildEligibilityIndex(
    state.employeeBrandAssignments,
    state.employeeProcessAssignments,
  );

  const empMap = new Map(state.employees.map((e) => [e.id, e]));
  const brandMap = new Map(state.brands.map((b) => [b.id, b]));
  const procMap = new Map(state.processes.map((p) => [p.id, p]));

  const scopedBrands = state.brands.filter(
    (b) => b.isActive && (rosterPeriod.scope === 'company' || b.podId === rosterPeriod.podId),
  );
  const scopedBrandIds = new Set(scopedBrands.map((b) => b.id));

  const scopedEmployees = state.employees.filter(
    (e) =>
      e.employmentStatus !== 'inactive' &&
      (rosterPeriod.scope === 'company' || e.podId === rosterPeriod.podId),
  );

  // Map assignments by date -> employeeId -> RosterAssignment
  const assignmentsByDateEmp = new Map<string, Map<string, RosterAssignment>>();
  const assignmentsByEmpDate = new Map<string, Map<string, RosterAssignment>>();

  for (const a of assignments) {
    if (a.rosterPeriodId !== rosterPeriod.id) continue;
    let dateEmpMap = assignmentsByDateEmp.get(a.date);
    if (!dateEmpMap) {
      dateEmpMap = new Map();
      assignmentsByDateEmp.set(a.date, dateEmpMap);
    }
    dateEmpMap.set(a.employeeId, a);

    let empDateMap = assignmentsByEmpDate.get(a.employeeId);
    if (!empDateMap) {
      empDateMap = new Map();
      assignmentsByEmpDate.set(a.employeeId, empDateMap);
    }
    empDateMap.set(a.date, a);
  }

  const conflicts: SchedulingConflict[] = [];
  const coverageMatrix: DailyCoverageCell[] = [];
  const nowIso = new Date().toISOString();
  const prevBySemanticKey = new Map<string, SchedulingConflict>();
  for (const pc of previousConflicts) {
    if (pc.rosterPeriodId === rosterPeriod.id) {
      prevBySemanticKey.set(
        `${pc.type}:${pc.date}:${pc.brandId ?? ''}:${pc.processId ?? ''}:${pc.employeeId ?? ''}`,
        pc,
      );
    }
  }
  const makeConflictId = (
    type: SchedulingConflict['type'],
    date: string,
    brandId: string | null,
    processId: string | null,
    employeeId: string | null,
  ) =>
    `conf-${rosterPeriod.id}-${type}-${date}-${brandId ?? 'none'}-${processId ?? 'none'}-${employeeId ?? 'none'}`;

  // Helper to get adjacent month/year
  const prevMonth = rosterPeriod.month === 1 ? 12 : rosterPeriod.month - 1;
  const prevYear = rosterPeriod.month === 1 ? rosterPeriod.year - 1 : rosterPeriod.year;
  const nextMonth = rosterPeriod.month === 12 ? 1 : rosterPeriod.month + 1;
  const nextYear = rosterPeriod.month === 12 ? rosterPeriod.year + 1 : rosterPeriod.year;

  const prevPeriod = state.rosterPeriods.find(
    (rp) =>
      rp.month === prevMonth &&
      rp.year === prevYear &&
      rp.scope === rosterPeriod.scope &&
      (rosterPeriod.scope === 'company' || rp.podId === rosterPeriod.podId),
  );
  const nextPeriod = state.rosterPeriods.find(
    (rp) =>
      rp.month === nextMonth &&
      rp.year === nextYear &&
      rp.scope === rosterPeriod.scope &&
      (rosterPeriod.scope === 'company' || rp.podId === rosterPeriod.podId),
  );

  const prevDates = prevPeriod ? getMonthDates(prevYear, prevMonth) : [];
  const nextDates = nextPeriod ? getMonthDates(nextYear, nextMonth) : [];

  const prevByEmpDate = new Map<string, RosterAssignment>();
  if (prevPeriod) {
    for (const a of state.rosterAssignments) {
      if (a.rosterPeriodId === prevPeriod.id) {
        prevByEmpDate.set(`${a.employeeId}:${a.date}`, a);
      }
    }
  }
  const nextByEmpDate = new Map<string, RosterAssignment>();
  if (nextPeriod) {
    for (const a of state.rosterAssignments) {
      if (a.rosterPeriodId === nextPeriod.id) {
        nextByEmpDate.set(`${a.employeeId}:${a.date}`, a);
      }
    }
  }

  // 1. Validate employee-level constraints (working on leave, restricted day, incompatible, consecutive days across month boundaries)
  for (const emp of scopedEmployees) {
    // Seed initial consecutiveWorkDays from trailing days of the previous month if available
    let consecutiveWorkDays = 0;
    if (prevPeriod && prevDates.length > 0) {
      for (let i = prevDates.length - 1; i >= 0; i--) {
        const prevAss = prevByEmpDate.get(`${emp.id}:${prevDates[i]}`);
        if (prevAss?.status === 'working') {
          consecutiveWorkDays++;
        } else {
          break;
        }
      }
    }
    const empDates = assignmentsByEmpDate.get(emp.id);

    for (const dateStr of dates) {
      const assignment = empDates?.get(dateStr);
      if (!assignment) continue;

      const isHoliday = holidayMap.has(dateStr);
      const dow = getDayOfWeek(dateStr);

      if (assignment.status === 'working') {
        consecutiveWorkDays++;
        const leave = getApprovedLeaveOnDate(state.leaves, emp.id, dateStr);
        if (leave) {
          conflicts.push({
            id: makeConflictId('assigned_on_leave', dateStr, assignment.allocations[0]?.brandId ?? null, assignment.allocations[0]?.processId ?? null, emp.id),
            rosterPeriodId: rosterPeriod.id,
            severity: 'critical',
            type: 'assigned_on_leave',
            date: dateStr,
            brandId: assignment.allocations[0]?.brandId ?? null,
            processId: assignment.allocations[0]?.processId ?? null,
            employeeId: emp.id,
            title: `${emp.fullName} scheduled during approved ${leave.leaveType}`,
            description: `${emp.fullName} (${emp.employeeCode}) is marked Working on ${dateStr}, which overlaps approved ${leave.leaveType} (${leave.startDate} to ${leave.endDate}: "${leave.reason}").`,
            suggestedResolution: `Update ${emp.fullName}'s assignment on ${dateStr} to Leave and assign a qualified backup for affected brands.`,
            recommendedEmployeeIds: [],
            status: 'open',
            createdAt: nowIso,
          });
        }

        if (emp.restrictedDaysOfWeek.includes(dow)) {
          conflicts.push({
            id: makeConflictId('assigned_on_weekly_off', dateStr, assignment.allocations[0]?.brandId ?? null, assignment.allocations[0]?.processId ?? null, emp.id),
            rosterPeriodId: rosterPeriod.id,
            severity: 'high',
            type: 'assigned_on_weekly_off',
            date: dateStr,
            brandId: assignment.allocations[0]?.brandId ?? null,
            processId: assignment.allocations[0]?.processId ?? null,
            employeeId: emp.id,
            title: `${emp.fullName} scheduled on restricted ${getWeekdayLong(dow)}`,
            description: `${emp.fullName} has an individual availability restriction on ${getWeekdayLong(dow)}s, but is assigned to work on ${dateStr}.`,
            suggestedResolution: `Move ${emp.fullName} to Weekly Off on ${dateStr} and reassign their allocations.`,
            recommendedEmployeeIds: [],
            status: 'open',
            createdAt: nowIso,
          });
        }

        if (
          isHoliday &&
          !emp.publicHolidayAvailable &&
          getAvailabilityOverrideOnDate(state.availabilityOverrides, emp.id, dateStr)?.status !==
            'available_override'
        ) {
          const holName = holidayMap.get(dateStr)?.name ?? 'Public Holiday';
          conflicts.push({
            id: makeConflictId('rule_violation', dateStr, assignment.allocations[0]?.brandId ?? null, assignment.allocations[0]?.processId ?? null, emp.id),
            rosterPeriodId: rosterPeriod.id,
            severity: 'high',
            type: 'rule_violation',
            date: dateStr,
            brandId: assignment.allocations[0]?.brandId ?? null,
            processId: assignment.allocations[0]?.processId ?? null,
            employeeId: emp.id,
            title: `${emp.fullName} scheduled on ${holName} without holiday eligibility`,
            description: `${emp.fullName} is marked unavailable for public holidays, yet is assigned Working on ${dateStr} (${holName}).`,
            suggestedResolution: `Reassign holiday coverage to an employee with public holiday availability.`,
            recommendedEmployeeIds: [],
            status: 'open',
            createdAt: nowIso,
          });
        }

        // Check incompatible / unqualified or excessive brand overload
        const distinctBrands = new Set(assignment.allocations.map((al) => al.brandId));
        for (const al of assignment.allocations) {
          if (!isEmployeeQualifiedForProcess(index, emp.id, al.processId, al.brandId)) {
            const bName = brandMap.get(al.brandId)?.name ?? al.brandId;
            const pName = procMap.get(al.processId)?.name ?? al.processId;
            conflicts.push({
              id: makeConflictId('overlapping_incompatible', dateStr, al.brandId, al.processId, emp.id),
              rosterPeriodId: rosterPeriod.id,
              severity: 'high',
              type: 'overlapping_incompatible',
              date: dateStr,
              brandId: al.brandId,
              processId: al.processId,
              employeeId: emp.id,
              title: `Unqualified process assignment: ${emp.fullName} on ${bName} (${pName})`,
              description: `${emp.fullName} does not have ${pName} configured in their process skill assignments for ${bName}.`,
              suggestedResolution: `Either assign a qualified specialist to ${bName} (${pName}) or add ${pName} to ${emp.fullName}'s profile.`,
              recommendedEmployeeIds: [],
              status: 'open',
              createdAt: nowIso,
            });
          }
        }

        if (distinctBrands.size > 3 || assignment.allocations.length > 5) {
          conflicts.push({
            id: makeConflictId('overlapping_incompatible', dateStr, null, null, emp.id),
            rosterPeriodId: rosterPeriod.id,
            severity: 'medium',
            type: 'overlapping_incompatible',
            date: dateStr,
            brandId: null,
            processId: null,
            employeeId: emp.id,
            title: `Workload overload for ${emp.fullName} on ${dateStr}`,
            description: `${emp.fullName} is assigned ${assignment.allocations.length} process slots across ${distinctBrands.size} brands on ${dateStr}, exceeding safe concurrent capacity.`,
            suggestedResolution: `Redistribute secondary brand coverage to a pod backup specialist.`,
            recommendedEmployeeIds: [],
            status: 'open',
            createdAt: nowIso,
          });
        }

        if (consecutiveWorkDays > state.settings.maxConsecutiveWorkDays) {
          conflicts.push({
            id: makeConflictId('rule_violation', dateStr, null, null, emp.id),
            rosterPeriodId: rosterPeriod.id,
            severity: 'medium',
            type: 'rule_violation',
            date: dateStr,
            brandId: null,
            processId: null,
            employeeId: emp.id,
            title: `Consecutive workday limit exceeded (${consecutiveWorkDays} days) for ${emp.fullName}`,
            description: `${emp.fullName} is scheduled for ${consecutiveWorkDays} consecutive working days as of ${dateStr} (including prior-month carry-over where applicable), exceeding the configured limit of ${state.settings.maxConsecutiveWorkDays} days.`,
            suggestedResolution: `Schedule a weekly off or comp-off for ${emp.fullName} and allocate backup coverage.`,
            recommendedEmployeeIds: [],
            gapReason: `${consecutiveWorkDays} consecutive workdays (max ${state.settings.maxConsecutiveWorkDays})`,
            status: 'open',
            createdAt: nowIso,
          });
        }
      } else {
        consecutiveWorkDays = 0;
      }
    }

    // Check forward into next month's initial days if nextMonth roster exists
    if (nextPeriod && consecutiveWorkDays > 0 && nextDates.length > 0) {
      let forwardStreak = consecutiveWorkDays;
      const limitCheck = Math.min(nextDates.length, state.settings.maxConsecutiveWorkDays + 2);
      for (let i = 0; i < limitCheck; i++) {
        const nd = nextDates[i];
        const nextAss = nextByEmpDate.get(`${emp.id}:${nd}`);
        if (nextAss?.status === 'working') {
          forwardStreak++;
          if (forwardStreak > state.settings.maxConsecutiveWorkDays) {
            conflicts.push({
              id: makeConflictId('rule_violation', nd, null, null, emp.id),
              rosterPeriodId: rosterPeriod.id,
              severity: 'medium',
              type: 'rule_violation',
              date: nd,
              brandId: null,
              processId: null,
              employeeId: emp.id,
              title: `Cross-month consecutive workday limit exceeded (${forwardStreak} days) for ${emp.fullName}`,
              description: `${emp.fullName}'s end-of-month schedule carries into ${nd} (next month) for ${forwardStreak} consecutive working days, exceeding the limit of ${state.settings.maxConsecutiveWorkDays} days.`,
              suggestedResolution: `Insert a weekly off near month-end or early next month for ${emp.fullName}.`,
              recommendedEmployeeIds: [],
              gapReason: `${forwardStreak} consecutive workdays across month boundary`,
              status: 'open',
              createdAt: nowIso,
            });
          }
        } else {
          break;
        }
      }
    }
  }

  // 2. Validate brand-process daily coverage across the entire month
  const activeRules = state.brandProcessRules.filter(
    (r) => r.isActive && scopedBrandIds.has(r.brandId),
  );

  // Track multi-brand impact if an employee is off/on leave and impacts 2+ brands on the same day
  const multiBrandGapTracker = new Map<string, Set<string>>(); // `${empId}:${date}` -> Set<brandId>

  for (const dateStr of dates) {
    const dateEmpMap = assignmentsByDateEmp.get(dateStr) ?? new Map<string, RosterAssignment>();

    for (const rule of activeRules) {
      const brand = brandMap.get(rule.brandId);
      const proc = procMap.get(rule.processId);
      if (!brand || !proc || !proc.isActive) continue;

      const isOperating = isBrandProcessOperating(rule, dateStr, holidayDates);
      const required = isOperating ? getRequiredStaffing(rule, dateStr) : 0;

      if (!isOperating) {
        coverageMatrix.push({
          date: dateStr,
          brandId: brand.id,
          processId: proc.id,
          required: 0,
          actual: 0,
          assignedEmployeeIds: [],
          isOperating: false,
          status: 'off_day',
        });
        continue;
      }

      // Count employees actually working this brand & process on dateStr
      const assignedEmpIds: string[] = [];
      for (const [empId, assignment] of dateEmpMap.entries()) {
        if (assignment.status !== 'working') continue;
        if (
          assignment.allocations.some(
            (al) => al.brandId === brand.id && al.processId === proc.id,
          )
        ) {
          assignedEmpIds.push(empId);
        }
      }

      const actual = assignedEmpIds.length;
      const cellStatus: DailyCoverageCell['status'] =
        actual === 0 ? 'uncovered' : actual < required ? 'understaffed' : 'covered';

      coverageMatrix.push({
        date: dateStr,
        brandId: brand.id,
        processId: proc.id,
        required,
        actual,
        assignedEmployeeIds: assignedEmpIds,
        isOperating: true,
        status: cellStatus,
      });

      if (actual < required) {
        // Determine why coverage is missing by inspecting normally assigned employees
        const assignedToBrand = (index.brandAssignmentsByBrand.get(brand.id) ?? []).filter((ba) =>
          isEmployeeQualifiedForProcess(index, ba.employeeId, proc.id, brand.id),
        );

        const reasons: string[] = [];
        const unavailablePrimaryIds = new Set<string>();

        for (const ba of assignedToBrand) {
          const emp = empMap.get(ba.employeeId);
          if (!emp) continue;
          const a = dateEmpMap.get(emp.id);
          const trackMultiBrand = () => {
            const empBrands = index.brandAssignmentsByEmp.get(emp.id) ?? [];
            if (empBrands.length > 1) {
              const key = `${emp.id}:${dateStr}`;
              const set = multiBrandGapTracker.get(key) ?? new Set<string>();
              set.add(brand.id);
              multiBrandGapTracker.set(key, set);
            }
          };

          if (a?.status === 'leave' || a?.status === 'comp_off') {
            const lv = getApprovedLeaveOnDate(state.leaves, emp.id, dateStr);
            reasons.push(
              `${emp.fullName} is on ${lv ? lv.leaveType.replace('_', '-') : a.status}${lv ? ` (${lv.reason})` : ''}`,
            );
            unavailablePrimaryIds.add(emp.id);
            trackMultiBrand();
          } else if (a?.status === 'weekly_off') {
            reasons.push(`${emp.fullName} is on scheduled weekly off (${getWeekdayLong(getDayOfWeek(dateStr))})`);
            unavailablePrimaryIds.add(emp.id);
            trackMultiBrand();
          } else if (a?.status === 'public_holiday') {
            const hol = holidayMap.get(dateStr);
            reasons.push(`${emp.fullName} is off for ${hol?.name ?? 'Public Holiday'}`);
            unavailablePrimaryIds.add(emp.id);
            trackMultiBrand();
          } else if (emp.employmentStatus === 'inactive') {
            reasons.push(`${emp.fullName} is inactive`);
            unavailablePrimaryIds.add(emp.id);
            trackMultiBrand();
          }
        }

        if (assignedToBrand.length === 0) {
          reasons.push(`No employees are currently assigned to ${brand.name} for ${proc.name}`);
        } else if (assignedToBrand.length < required && reasons.length === 0) {
          reasons.push(
            `Only ${assignedToBrand.length} qualified employee(s) assigned, while minimum daily requirement is ${required}`,
          );
        }

        const recommendations = recommendReplacementEmployees({
          dateStr,
          brand,
          process: proc,
          employees: state.employees,
          assignmentsOnDate: dateEmpMap,
          leaves: state.leaves,
          overrides: state.availabilityOverrides,
          holidayMap,
          index,
          excludeEmployeeIds: unavailablePrimaryIds,
        });

        const recNames = recommendations.map((r) => `${r.fullName} (${r.employeeCode})`).join(', ');
        const isZeroCoverage = actual === 0;
        const firstAffectedEmpId =
          assignedToBrand.length === 1 ? assignedToBrand[0].employeeId : null;
        const conflictType = isZeroCoverage ? 'no_available_employee' : 'insufficient_staffing';
        const reasonSummary = reasons.join('; ') || 'No available eligible employee';
        conflicts.push({
          id: makeConflictId(conflictType, dateStr, brand.id, proc.id, firstAffectedEmpId),
          rosterPeriodId: rosterPeriod.id,
          severity: isZeroCoverage ? 'critical' : 'high',
          type: conflictType,
          date: dateStr,
          brandId: brand.id,
          processId: proc.id,
          employeeId: firstAffectedEmpId,
          title: isZeroCoverage
            ? `No coverage: ${brand.name} — ${proc.code}`
            : `Understaffed (${actual}/${required}): ${brand.name} — ${proc.code}`,
          description: `${brand.name} requires ${required} specialist(s) for ${proc.name} on ${dateStr} (${rule.operatingCalendar}), but only ${actual} scheduled. Root cause: ${reasonSummary}.`,
          suggestedResolution:
            recommendations.length > 0
              ? `Assign available backup specialist: ${recNames}.`
              : `No idle qualified backup found in current roster; consider cross-training a pod associate or adjusting leave/weekly-off.`,
          recommendedEmployeeIds: recommendations.map((r) => r.id),
          requiredStaffing: required,
          availableStaffing: actual,
          gapReason: reasonSummary,
          status: 'open',
          createdAt: nowIso,
        });
      }
    }
  }

  // 3. Emit explicit Multi-Brand Impact alerts when one employee's unavailability leaves 2+ brands exposed
  for (const [key, brandIdSet] of multiBrandGapTracker.entries()) {
    if (brandIdSet.size < 2) continue;
    const [empId, dateStr] = key.split(':');
    const emp = empMap.get(empId);
    if (!emp) continue;
    const brandNames = Array.from(brandIdSet)
      .map((id) => brandMap.get(id)?.name ?? id)
      .join(' and ');
    const firstBrandId = Array.from(brandIdSet)[0];
    conflicts.push({
      id: makeConflictId('multi_brand_gap', dateStr, firstBrandId, null, emp.id),
      rosterPeriodId: rosterPeriod.id,
      severity: 'critical',
      type: 'multi_brand_gap',
      date: dateStr,
      brandId: firstBrandId,
      processId: null,
      employeeId: emp.id,
      title: `Multi-brand cascade: ${emp.fullName} unavailable impacts ${brandIdSet.size} brands`,
      description: `${emp.fullName} is the primary owner for multiple brands (${brandNames}). Their unavailability on ${dateStr} creates simultaneous coverage gaps across ${brandIdSet.size} client accounts.`,
      suggestedResolution: `Assign separate backup relief for each impacted brand (${brandNames}) on ${dateStr} to avoid single-point-of-failure downtime.`,
      recommendedEmployeeIds: [],
      status: 'open',
      createdAt: nowIso,
    });
  }

  // 4. Record low-severity preference overrides (where mandatory coverage overrode preferred weekly off)
  for (const ov of preferenceOverrides) {
    const emp = empMap.get(ov.employeeId);
    if (!emp) continue;
    conflicts.push({
      id: makeConflictId('preference_violated', ov.date, null, null, emp.id),
      rosterPeriodId: rosterPeriod.id,
      severity: 'low',
      type: 'preference_violated',
      date: ov.date,
      brandId: null,
      processId: null,
      employeeId: emp.id,
      title: `Preferred weekly off overridden for ${emp.fullName}`,
      description: `${emp.fullName}'s preferred weekly off (${getWeekdayLong(ov.preferredDay)}) on ${ov.date} was shifted to another day in the week to satisfy mandatory client coverage requirements.`,
      suggestedResolution: `Mandatory coverage took priority; no action needed unless manager wants to manually swap with a backup.`,
      recommendedEmployeeIds: [],
      status: 'acknowledged',
      createdAt: nowIso,
    });
  }

  // Preserve previously acknowledged state & notes across revalidations
  for (let i = 0; i < conflicts.length; i++) {
    const c = conflicts[i];
    const key = `${c.type}:${c.date}:${c.brandId ?? ''}:${c.processId ?? ''}:${c.employeeId ?? ''}`;
    const prev = prevBySemanticKey.get(key);
    if (prev && prev.status === 'acknowledged') {
      conflicts[i] = {
        ...c,
        status: 'acknowledged',
        resolutionNote: prev.resolutionNote,
        resolvedAt: prev.resolvedAt,
      };
    }
  }

  const severityOrder: Record<SchedulingConflict['severity'], number> = {
    critical: 0,
    high: 1,
    medium: 2,
    low: 3,
  };
  conflicts.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity] || a.date.localeCompare(b.date));

  return { conflicts, coverageMatrix };
}
