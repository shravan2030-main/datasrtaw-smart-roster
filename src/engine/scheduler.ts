import type {
  BrandProcessAllocation,
  BrandProcessRule,
  DayAssignmentStatus,
  Employee,
  RosterAssignment,
  RosterDatabaseState,
  RosterGenerationSummary,
  RosterPeriod,
} from '../types/roster';
import {
  buildHolidayMap,
  getDayOfWeek,
  getMonthDates,
  getRequiredStaffing,
  getWeekBucket,
  isBrandProcessOperating,
} from './dateUtils';
import {
  buildEligibilityIndex,
  isEmployeeEligibleForBrandProcess,
  isEmployeeHardUnavailable,
  validateRosterPeriod,
} from './validator';

export interface GenerateRosterParams {
  month: number;
  year: number;
  scope: 'company' | 'pod';
  podId: string | null;
  state: RosterDatabaseState;
}

/**
 * Deterministic Constraint-Based Monthly Roster Generator.
 *
 * Priority hierarchy:
 * 1. Mandatory hard constraints: approved leaves, comp-offs, restricted days, holiday eligibility.
 * 2. Mandatory operational coverage: required daily staffing across active brand-process rules.
 * 3. Soft preferences & fairness: preferred weekly off, fair weekly-off distribution, balanced workload.
 */
export function generateMonthlyRoster(params: GenerateRosterParams): RosterGenerationSummary {
  const { month, year, scope, podId, state } = params;
  const nowIso = new Date().toISOString();
  const periodId = `rp-${year}-${String(month).padStart(2, '0')}-${scope === 'pod' && podId ? podId : 'company'}`;

  const rosterPeriod: RosterPeriod = {
    id: periodId,
    month,
    year,
    scope,
    podId: scope === 'pod' ? podId : null,
    status: 'validated',
    generatedAt: nowIso,
    publishedAt: null,
    notes: `Deterministic constraint-based roster for ${scope === 'pod' ? `Pod ${podId}` : 'All Pods'}`,
  };

  const dates = getMonthDates(year, month);
  const holidayMap = buildHolidayMap(state.publicHolidays);
  const holidayDates = new Set(holidayMap.keys());
  const index = buildEligibilityIndex(
    state.employeeBrandAssignments,
    state.employeeProcessAssignments,
  );

  const scopedEmployees = state.employees
    .filter(
      (e) =>
        e.employmentStatus !== 'inactive' &&
        (scope === 'company' || e.podId === podId),
    )
    .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode));

  const scopedBrands = state.brands.filter(
    (b) => b.isActive && (scope === 'company' || b.podId === podId),
  );
  const scopedBrandIds = new Set(scopedBrands.map((b) => b.id));
  const brandMap = new Map(scopedBrands.map((b) => [b.id, b]));
  const procMap = new Map(state.processes.filter((p) => p.isActive).map((p) => [p.id, p]));

  const activeRules = state.brandProcessRules
    .filter((r) => r.isActive && scopedBrandIds.has(r.brandId) && procMap.has(r.processId))
    // Schedule stricter multi-staffing & 365-day rules first
    .sort((a, b) => {
      const staffDiff = b.minDailyStaffing - a.minDailyStaffing;
      if (staffDiff !== 0) return staffDiff;
      return a.id.localeCompare(b.id);
    });

  // Step 1: Precompute hard unavailability for every employee and date
  const hardUnavail = new Map<
    string,
    Map<string, { status: DayAssignmentStatus; reason: string }>
  >();

  for (const emp of scopedEmployees) {
    const empMap = new Map<string, { status: DayAssignmentStatus; reason: string }>();
    for (const dateStr of dates) {
      const isHoliday = holidayDates.has(dateStr);
      const check = isEmployeeHardUnavailable(
        emp,
        dateStr,
        isHoliday,
        state.leaves,
        state.availabilityOverrides,
      );
      if (check.unavailable && check.reasonStatus) {
        if (check.reasonStatus === 'leave') {
          empMap.set(dateStr, { status: 'leave', reason: check.reasonText });
        } else if (check.reasonStatus === 'comp_off') {
          empMap.set(dateStr, { status: 'comp_off', reason: check.reasonText });
        } else if (check.reasonStatus === 'public_holiday') {
          // Only mark public_holiday if they aren't overridden
          empMap.set(dateStr, { status: 'public_holiday', reason: check.reasonText });
        } else if (check.reasonStatus === 'restricted') {
          empMap.set(dateStr, { status: 'weekly_off', reason: check.reasonText });
        }
      }
    }
    hardUnavail.set(emp.id, empMap);
  }

  // Step 2: Determine weekly off day per employee per week bucket (balancing mandatory coverage vs preferences)
  const weeklyOffDatesByEmp = new Map<string, Set<string>>();
  const preferenceOverrides: Array<{ employeeId: string; date: string; preferredDay: number }> = [];
  let preferredOffHonoredCount = 0;
  let preferredOffTotalCount = 0;

  // Group dates by week bucket
  const weekBuckets = new Map<number, string[]>();
  for (const d of dates) {
    const wb = getWeekBucket(d);
    const list = weekBuckets.get(wb) ?? [];
    list.push(d);
    weekBuckets.set(wb, list);
  }

  // Track how many employees are already off on each date per brand-process to protect min staffing
  const plannedOffSet = new Map<string, Set<string>>(); // empId -> Set<dateStr>
  for (const emp of scopedEmployees) {
    plannedOffSet.set(emp.id, new Set());
    weeklyOffDatesByEmp.set(emp.id, new Set());
  }

  const getRulesForEmployee = (emp: Employee): BrandProcessRule[] =>
    activeRules.filter((r) => isEmployeeEligibleForBrandProcess(index, emp, r.brandId, r.processId));

  const countUncoveredSlotsIfOff = (emp: Employee, dateStr: string): number => {
    const empRules = getRulesForEmployee(emp);
    let gaps = 0;
    for (const rule of empRules) {
      if (!isBrandProcessOperating(rule, dateStr, holidayDates)) continue;
      const required = getRequiredStaffing(rule, dateStr);
      let otherAvailableCount = 0;
      for (const peer of scopedEmployees) {
        if (peer.id === emp.id) continue;
        if (!isEmployeeEligibleForBrandProcess(index, peer, rule.brandId, rule.processId)) continue;
        if (hardUnavail.get(peer.id)?.has(dateStr)) continue;
        if (plannedOffSet.get(peer.id)?.has(dateStr)) continue;
        otherAvailableCount++;
      }
      if (otherAvailableCount < required) {
        gaps++;
      }
    }
    return gaps;
  };

  const isDaySafeForOff = (emp: Employee, dateStr: string): boolean =>
    countUncoveredSlotsIfOff(emp, dateStr) === 0;

  const maxConsec = Math.max(4, state.settings.maxConsecutiveWorkDays);

  // Check previous month's trailing working streak if a previous period exists
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;
  const prevPeriod = state.rosterPeriods.find(
    (rp) =>
      rp.month === prevMonth &&
      rp.year === prevYear &&
      rp.scope === scope &&
      (scope === 'company' || rp.podId === podId),
  );
  const prevTrailingWorkDays = new Map<string, number>();
  if (prevPeriod) {
    const prevDates = getMonthDates(prevYear, prevMonth);
    const prevMap = new Map<string, RosterAssignment>();
    for (const a of state.rosterAssignments) {
      if (a.rosterPeriodId === prevPeriod.id) {
        prevMap.set(`${a.employeeId}:${a.date}`, a);
      }
    }
    for (const emp of scopedEmployees) {
      let streak = 0;
      for (let i = prevDates.length - 1; i >= 0; i--) {
        if (prevMap.get(`${emp.id}:${prevDates[i]}`)?.status === 'working') {
          streak++;
        } else {
          break;
        }
      }
      prevTrailingWorkDays.set(emp.id, streak);
    }
  }

  const getLastNonWorkDayNum = (empId: string, beforeDateStr: string): number => {
    let last = -(prevTrailingWorkDays.get(empId) ?? 0);
    const empUnavail = hardUnavail.get(empId)!;
    const empOff = plannedOffSet.get(empId)!;
    for (const d of dates) {
      if (d >= beforeDateStr) break;
      if (empUnavail.has(d) || empOff.has(d)) {
        last = Number(d.slice(8));
      }
    }
    return last;
  };

  const respectsConsecutiveLimit = (empId: string, candidateDate: string): boolean => {
    const lastOff = getLastNonWorkDayNum(empId, candidateDate);
    const candDay = Number(candidateDate.slice(8));
    return candDay - lastOff - 1 <= maxConsec;
  };

  for (const [wb, weekDates] of weekBuckets.entries()) {
    // Trailing partial week (days 29-31): assign an off if preferred off falls here safely OR if consecutive-day limit would otherwise be breached
    if (weekDates.length < 4 && wb > 3) {
      for (const emp of scopedEmployees) {
        const empUnavail = hardUnavail.get(emp.id)!;
        const availableDays = weekDates.filter((d) => !empUnavail.has(d));
        if (availableDays.length === 0) continue;

        const prefDate =
          emp.preferredWeeklyOff !== null
            ? availableDays.find((d) => getDayOfWeek(d) === emp.preferredWeeklyOff)
            : undefined;
        const lastNonWork = getLastNonWorkDayNum(emp.id, '9999-99-99');
        const wouldExceedMaxConsec = dates.length - lastNonWork > maxConsec;

        if (prefDate && isDaySafeForOff(emp, prefDate)) {
          plannedOffSet.get(emp.id)!.add(prefDate);
          weeklyOffDatesByEmp.get(emp.id)!.add(prefDate);
          preferredOffTotalCount++;
          preferredOffHonoredCount++;
        } else if (wouldExceedMaxConsec) {
          const safeDays = availableDays.filter(
            (d) => isDaySafeForOff(emp, d) && respectsConsecutiveLimit(emp.id, d),
          );
          const pick =
            safeDays[0] ??
            availableDays.filter((d) => respectsConsecutiveLimit(emp.id, d)).sort(
              (a, b) => countUncoveredSlotsIfOff(emp, a) - countUncoveredSlotsIfOff(emp, b),
            )[0];
          if (pick) {
            plannedOffSet.get(emp.id)!.add(pick);
            weeklyOffDatesByEmp.get(emp.id)!.add(pick);
          }
        }
      }
      continue;
    }

    for (const emp of scopedEmployees) {
      const empUnavail = hardUnavail.get(emp.id)!;
      // Check if employee already has a restricted-day weekly off in this week
      const alreadyRestrictedOff = weekDates.some(
        (d) => empUnavail.get(d)?.status === 'weekly_off',
      );
      if (alreadyRestrictedOff) continue;

      const availableDaysInWeek = weekDates.filter((d) => !empUnavail.has(d));
      if (availableDaysInWeek.length === 0) continue;

      const prefDay = emp.preferredWeeklyOff;
      if (prefDay !== null && weekDates.some((d) => getDayOfWeek(d) === prefDay)) {
        preferredOffTotalCount++;
      }

      // Check preferred day first
      const prefDate =
        prefDay !== null
          ? availableDaysInWeek.find((d) => getDayOfWeek(d) === prefDay)
          : undefined;

      // Safe days in this week (days that do NOT break any client's minimum coverage)
      const safeDays = availableDaysInWeek.filter((d) => isDaySafeForOff(emp, d));
      const safeConsecDays = safeDays.filter((d) => respectsConsecutiveLimit(emp.id, d));

      let chosenOffDate: string | undefined;

      if (
        state.settings.prioritizePreferredWeeklyOff &&
        prefDate &&
        safeDays.includes(prefDate) &&
        (safeConsecDays.length === 0 || safeConsecDays.includes(prefDate))
      ) {
        chosenOffDate = prefDate;
        preferredOffHonoredCount++;
      } else if (safeDays.length > 0) {
        const pool = safeConsecDays.length > 0 ? safeConsecDays : safeDays;
        const lastOff = getLastNonWorkDayNum(emp.id, pool[0]);
        // Fair distribution: avoid bunching an off day immediately after a leave/off (< 4 workdays) when better-spaced safe days exist
        chosenOffDate = [...pool].sort((a, b) => {
          const aTooSoon = Number(a.slice(8)) - lastOff - 1 < 4 ? 1 : 0;
          const bTooSoon = Number(b.slice(8)) - lastOff - 1 < 4 ? 1 : 0;
          if (aTooSoon !== bTooSoon) return aTooSoon - bTooSoon;
          const aOffCount = scopedEmployees.filter((e) => plannedOffSet.get(e.id)?.has(a)).length;
          const bOffCount = scopedEmployees.filter((e) => plannedOffSet.get(e.id)?.has(b)).length;
          if (aOffCount !== bOffCount) return aOffCount - bOffCount;
          const aSun = getDayOfWeek(a) === 0 ? 0 : 1;
          const bSun = getDayOfWeek(b) === 0 ? 0 : 1;
          return aSun - bSun || a.localeCompare(b);
        })[0];

        if (prefDate && chosenOffDate !== prefDate) {
          preferenceOverrides.push({
            employeeId: emp.id,
            date: prefDate,
            preferredDay: prefDay!,
          });
        }
      } else {
        // No zero-gap day exists (e.g. single-resource 7-day brand with no backup).
        // Honor preferred weekly off if it respects consecutive-day rest (e.g., so holiday volunteers work holidays);
        // otherwise pick the day within consecutive limit that minimizes uncovered client slots.
        const consecPool = availableDaysInWeek.filter((d) => respectsConsecutiveLimit(emp.id, d));
        const candidatePool = consecPool.length > 0 ? consecPool : availableDaysInWeek;
        if (prefDate && candidatePool.includes(prefDate)) {
          chosenOffDate = prefDate;
          preferredOffHonoredCount++;
        } else {
          chosenOffDate = [...candidatePool].sort((a, b) => {
            const gapDiff = countUncoveredSlotsIfOff(emp, a) - countUncoveredSlotsIfOff(emp, b);
            if (gapDiff !== 0) return gapDiff;
            const aSun = getDayOfWeek(a) === 0 ? 0 : 1;
            const bSun = getDayOfWeek(b) === 0 ? 0 : 1;
            return aSun - bSun || a.localeCompare(b);
          })[0];
          if (prefDate && chosenOffDate && chosenOffDate !== prefDate) {
            preferenceOverrides.push({
              employeeId: emp.id,
              date: prefDate,
              preferredDay: prefDay!,
            });
          }
        }
      }

      if (chosenOffDate) {
        plannedOffSet.get(emp.id)!.add(chosenOffDate);
        weeklyOffDatesByEmp.get(emp.id)!.add(chosenOffDate);
      }
    }
  }

  // Step 3: Build daily RosterAssignment objects and allocate employees to operating brand-processes
  const assignments: RosterAssignment[] = [];
  const assignmentMap = new Map<string, RosterAssignment>(); // `${empId}:${date}`
  const workDayCounts = new Map<string, number>();
  for (const emp of scopedEmployees) workDayCounts.set(emp.id, 0);

  for (const dateStr of dates) {
    const isHoliday = holidayDates.has(dateStr);

    // Initialize day status per employee
    for (const emp of scopedEmployees) {
      const unavail = hardUnavail.get(emp.id)!.get(dateStr);
      const isWeeklyOff = weeklyOffDatesByEmp.get(emp.id)!.has(dateStr);

      let status: DayAssignmentStatus = 'working';
      if (unavail) {
        status = unavail.status;
      } else if (isWeeklyOff) {
        status = 'weekly_off';
      } else if (isHoliday) {
        // Even if publicHolidayAvailable is true, if NONE of their brand-processes operate on holiday, mark public_holiday
        const anyOperatingOnHoliday = getRulesForEmployee(emp).some((r) =>
          isBrandProcessOperating(r, dateStr, holidayDates),
        );
        if (!anyOperatingOnHoliday) {
          status = 'public_holiday';
        }
      }

      const assignment: RosterAssignment = {
        id: `ra-${periodId}-${emp.id}-${dateStr}`,
        rosterPeriodId: periodId,
        date: dateStr,
        employeeId: emp.id,
        status,
        allocations: [],
        isManualOverride: false,
        updatedAt: nowIso,
      };
      assignments.push(assignment);
      assignmentMap.set(`${emp.id}:${dateStr}`, assignment);
    }

    // Allocate employees to every operating Brand-Process rule on dateStr
    for (const rule of activeRules) {
      if (!isBrandProcessOperating(rule, dateStr, holidayDates)) continue;
      const required = getRequiredStaffing(rule, dateStr);
      const brand = brandMap.get(rule.brandId);
      const proc = procMap.get(rule.processId);
      if (!brand || !proc) continue;

      // Eligible employees who are marked 'working' on dateStr
      const candidates = scopedEmployees
        .filter((emp) => {
          if (!isEmployeeEligibleForBrandProcess(index, emp, brand.id, proc.id)) return false;
          const a = assignmentMap.get(`${emp.id}:${dateStr}`);
          return a?.status === 'working';
        })
        .sort((a, b) => {
          const baA = index.brandAssignmentsByEmp.get(a.id)?.find((x) => x.brandId === brand.id);
          const baB = index.brandAssignmentsByEmp.get(b.id)?.find((x) => x.brandId === brand.id);
          const roleRank = (role?: string) => (role === 'dedicated' ? 0 : role === 'shared' ? 1 : 2);
          const rDiff = roleRank(baA?.roleType) - roleRank(baB?.roleType);
          if (rDiff !== 0) return rDiff;

          const allocA = assignmentMap.get(`${a.id}:${dateStr}`)!.allocations.length;
          const allocB = assignmentMap.get(`${b.id}:${dateStr}`)!.allocations.length;
          if (allocA !== allocB) return allocA - allocB;

          const wDiff = (workDayCounts.get(a.id) ?? 0) - (workDayCounts.get(b.id) ?? 0);
          if (wDiff !== 0) return wDiff;

          return a.employeeCode.localeCompare(b.employeeCode);
        });

      let assignedCount = 0;
      for (const candidate of candidates) {
        if (assignedCount >= required) break;
        const a = assignmentMap.get(`${candidate.id}:${dateStr}`)!;
        const alreadyAllocated = a.allocations.some(
          (al) => al.brandId === brand.id && al.processId === proc.id,
        );
        if (!alreadyAllocated) {
          const alloc: BrandProcessAllocation = { brandId: brand.id, processId: proc.id };
          a.allocations.push(alloc);
        }
        assignedCount++;
      }
    }

    // Increment work day counts for employees working on dateStr
    for (const emp of scopedEmployees) {
      const a = assignmentMap.get(`${emp.id}:${dateStr}`)!;
      if (a.status === 'working') {
        workDayCounts.set(emp.id, (workDayCounts.get(emp.id) ?? 0) + 1);
      }
    }
  }

  // Step 4: Validate generated roster and detect all conflicts
  const validation = validateRosterPeriod({
    rosterPeriod,
    assignments,
    state,
    preferenceOverrides,
  });

  const operatingCells = validation.coverageMatrix.filter((c) => c.isOperating);
  const coveredCells = operatingCells.filter((c) => c.status === 'covered');

  const totalWorkDaysAssigned = assignments.filter((a) => a.status === 'working').length;
  const totalWeeklyOffsAssigned = assignments.filter((a) => a.status === 'weekly_off').length;

  return {
    rosterPeriod,
    assignments,
    conflicts: validation.conflicts,
    coverageMatrix: validation.coverageMatrix,
    stats: {
      totalOperatingSlots: operatingCells.length,
      coveredSlots: coveredCells.length,
      coveragePercent:
        operatingCells.length > 0
          ? Math.round((coveredCells.length / operatingCells.length) * 1000) / 10
          : 100,
      totalWorkDaysAssigned,
      totalWeeklyOffsAssigned,
      preferredOffHonoredCount,
      preferredOffTotalCount,
      criticalConflicts: validation.conflicts.filter((c) => c.severity === 'critical').length,
      highConflicts: validation.conflicts.filter((c) => c.severity === 'high').length,
      mediumConflicts: validation.conflicts.filter((c) => c.severity === 'medium').length,
      lowConflicts: validation.conflicts.filter((c) => c.severity === 'low').length,
    },
  };
}
