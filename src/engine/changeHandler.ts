import type {
  BrandProcessAllocation,
  RosterAssignment,
  RosterDatabaseState,
  RosterPeriod,
  SchedulingConflict,
} from '../types/roster';
import { isDateInRange } from './dateUtils';
import { validateRosterPeriod } from './validator';

export interface LeaveImpactResult {
  updatedState: RosterDatabaseState;
  impactedDates: string[];
  droppedAllocations: Array<{ date: string; allocations: BrandProcessAllocation[] }>;
  newConflicts: SchedulingConflict[];
  allPeriodConflicts: SchedulingConflict[];
  summary: string;
}

/**
 * Post-generation Leave Approval & Partial Revalidation Handler (Section 14).
 *
 * Updates ONLY the affected employee's assignments on the leave dates without
 * silently regenerating or overwriting unrelated employees' schedules, then
 * revalidates coverage and generates ranked backup recommendations.
 */
export function approveLeaveAndRevalidate(params: {
  leaveId: string;
  approvedBy: string;
  rosterPeriodId: string | null;
  state: RosterDatabaseState;
}): LeaveImpactResult {
  const { leaveId, approvedBy, rosterPeriodId, state } = params;
  const nowIso = new Date().toISOString();

  const leave = state.leaves.find((l) => l.id === leaveId);
  if (!leave) {
    throw new Error(`Leave request ${leaveId} not found`);
  }

  const emp = state.employees.find((e) => e.id === leave.employeeId);
  const updatedLeaves = state.leaves.map((l) =>
    l.id === leaveId ? { ...l, status: 'approved' as const, approvedBy, updatedAt: nowIso } : l,
  );

  const impactedDates: string[] = [];
  const droppedAllocations: Array<{ date: string; allocations: BrandProcessAllocation[] }> = [];

  // Select target roster period (specified or latest)
  const targetPeriod: RosterPeriod | undefined = rosterPeriodId
    ? state.rosterPeriods.find((rp) => rp.id === rosterPeriodId)
    : state.rosterPeriods[state.rosterPeriods.length - 1];

  let updatedAssignments = [...state.rosterAssignments];

  if (targetPeriod) {
    updatedAssignments = state.rosterAssignments.map((a) => {
      if (
        a.rosterPeriodId === targetPeriod.id &&
        a.employeeId === leave.employeeId &&
        isDateInRange(a.date, leave.startDate, leave.endDate)
      ) {
        impactedDates.push(a.date);
        if (a.allocations.length > 0) {
          droppedAllocations.push({ date: a.date, allocations: a.allocations });
        }
        return {
          ...a,
          status: leave.leaveType === 'comp_off' ? ('comp_off' as const) : ('leave' as const),
          allocations: [],
          isManualOverride: true,
          overrideReason: `Approved ${leave.leaveType} leave (${leave.reason})`,
          updatedAt: nowIso,
        };
      }
      return a;
    });
  }

  const intermediateState: RosterDatabaseState = {
    ...state,
    leaves: updatedLeaves,
    rosterAssignments: updatedAssignments,
  };

  let allPeriodConflicts = state.conflicts;
  let newConflicts: SchedulingConflict[] = [];

  if (targetPeriod) {
    const existingOtherPeriodConflicts = state.conflicts.filter(
      (c) => c.rosterPeriodId !== targetPeriod.id,
    );
    const prevIds = new Set(
      state.conflicts
        .filter((c) => c.rosterPeriodId === targetPeriod.id)
        .map((c) => `${c.date}:${c.brandId}:${c.processId}:${c.type}`),
    );

    const validation = validateRosterPeriod({
      rosterPeriod: targetPeriod,
      assignments: updatedAssignments.filter((a) => a.rosterPeriodId === targetPeriod.id),
      state: intermediateState,
      previousConflicts: state.conflicts,
    });

    newConflicts = validation.conflicts.filter(
      (c) => !prevIds.has(`${c.date}:${c.brandId}:${c.processId}:${c.type}`),
    );

    allPeriodConflicts = [...existingOtherPeriodConflicts, ...validation.conflicts];
  }

  const impactedBrandIds = new Set(
    droppedAllocations.flatMap((d) => d.allocations.map((al) => al.brandId)),
  );
  const impactedBrandNames = Array.from(impactedBrandIds).map(
    (id) => state.brands.find((b) => b.id === id)?.name ?? id,
  );

  const summary =
    targetPeriod && impactedDates.length > 0
      ? `Approved ${emp?.fullName ?? 'employee'}'s leave (${leave.startDate} to ${leave.endDate}). Updated ${impactedDates.length} roster day(s); detected ${newConflicts.length} new coverage conflict(s)${
          impactedBrandNames.length > 0 ? ` affecting ${impactedBrandNames.join(', ')}` : ''
        }.`
      : `Approved ${emp?.fullName ?? 'employee'}'s leave (${leave.startDate} to ${leave.endDate}). No active roster dates affected.`;

  const updatedState: RosterDatabaseState = {
    ...intermediateState,
    conflicts: allPeriodConflicts,
    changeLogs: [
      {
        id: `log-${Date.now()}`,
        timestamp: nowIso,
        actor: approvedBy,
        action: 'Leave Approved & Roster Revalidated',
        details: summary,
        affectedDate: leave.startDate,
        affectedEmployeeId: leave.employeeId,
      },
      ...state.changeLogs,
    ],
  };

  return {
    updatedState,
    impactedDates,
    droppedAllocations,
    newConflicts,
    allPeriodConflicts,
    summary,
  };
}

/**
 * Resolves a coverage conflict by assigning a backup/replacement employee
 * to the uncovered brand+process on that specific date (preserving the rest of the roster).
 */
export function resolveConflictWithReplacement(params: {
  conflictId: string;
  replacementEmployeeId: string;
  coverAllProcessesForBrandOnDate: boolean;
  actor: string;
  state: RosterDatabaseState;
}): RosterDatabaseState {
  const { conflictId, replacementEmployeeId, coverAllProcessesForBrandOnDate, actor, state } = params;
  const nowIso = new Date().toISOString();
  const conflict = state.conflicts.find((c) => c.id === conflictId);
  if (!conflict || !conflict.brandId) {
    throw new Error('Conflict or brand reference not found');
  }

  const period = state.rosterPeriods.find((rp) => rp.id === conflict.rosterPeriodId);
  if (!period) {
    throw new Error('Roster period not found');
  }

  const replacementEmp = state.employees.find((e) => e.id === replacementEmployeeId);
  const brand = state.brands.find((b) => b.id === conflict.brandId);

  // Gather process IDs to cover on that date for this brand
  const targetProcessIds = new Set<string>();
  if (conflict.processId) targetProcessIds.add(conflict.processId);
  if (coverAllProcessesForBrandOnDate) {
    for (const c of state.conflicts) {
      if (
        c.rosterPeriodId === conflict.rosterPeriodId &&
        c.date === conflict.date &&
        c.brandId === conflict.brandId &&
        c.processId &&
        c.status === 'open'
      ) {
        targetProcessIds.add(c.processId);
      }
    }
  }

  let foundAssignment = false;
  const updatedAssignments: RosterAssignment[] = state.rosterAssignments.map((a) => {
    if (
      a.rosterPeriodId === conflict.rosterPeriodId &&
      a.employeeId === replacementEmployeeId &&
      a.date === conflict.date
    ) {
      foundAssignment = true;
      const merged = [...a.allocations];
      for (const pid of targetProcessIds) {
        if (!merged.some((al) => al.brandId === conflict.brandId && al.processId === pid)) {
          merged.push({ brandId: conflict.brandId!, processId: pid });
        }
      }
      return {
        ...a,
        status: 'working',
        allocations: merged,
        isManualOverride: true,
        overrideReason: `Assigned to cover ${brand?.name ?? 'brand'} conflict on ${conflict.date}`,
        updatedAt: nowIso,
      };
    }
    return a;
  });

  if (!foundAssignment) {
    updatedAssignments.push({
      id: `ra-${conflict.rosterPeriodId}-${replacementEmployeeId}-${conflict.date}`,
      rosterPeriodId: conflict.rosterPeriodId,
      date: conflict.date,
      employeeId: replacementEmployeeId,
      status: 'working',
      allocations: Array.from(targetProcessIds).map((pid) => ({
        brandId: conflict.brandId!,
        processId: pid,
      })),
      isManualOverride: true,
      overrideReason: `Assigned to cover ${brand?.name ?? 'brand'} conflict on ${conflict.date}`,
      updatedAt: nowIso,
    });
  }

  // Also ensure replacement employee has process qualification if they were cross-assigned manually,
  // or keep validation honest: only validate against current rules
  const nextState: RosterDatabaseState = {
    ...state,
    rosterAssignments: updatedAssignments,
  };

  const validation = validateRosterPeriod({
    rosterPeriod: period,
    assignments: updatedAssignments.filter((a) => a.rosterPeriodId === period.id),
    state: nextState,
    previousConflicts: state.conflicts,
  });

  const otherPeriodConflicts = state.conflicts.filter((c) => c.rosterPeriodId !== period.id);

  return {
    ...nextState,
    conflicts: [...otherPeriodConflicts, ...validation.conflicts],
    changeLogs: [
      {
        id: `log-${Date.now()}`,
        timestamp: nowIso,
        actor,
        action: 'Conflict Resolved via Backup Assignment',
        details: `Assigned ${replacementEmp?.fullName ?? replacementEmployeeId} to cover ${brand?.name ?? 'brand'} (${Array.from(targetProcessIds).length} process(es)) on ${conflict.date}.`,
        affectedDate: conflict.date,
        affectedEmployeeId: replacementEmployeeId,
        affectedBrandId: conflict.brandId,
      },
      ...state.changeLogs,
    ],
  };
}
