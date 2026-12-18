import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type {
  AppSettings,
  Brand,
  BrandProcessAllocation,
  BrandProcessRule,
  DayAssignmentStatus,
  Employee,
  EmployeeAvailabilityOverride,
  LeaveRequest,
  Pod,
  Process,
  PublicHoliday,
  RosterAssignment,
  RosterDatabaseState,
  RosterGenerationSummary,
  RosterPeriod,
  SchedulingConflict,
} from '../types/roster';
import { createInitialDatabaseState } from '../data/seedData';
import { ApiError, apiClient, isApiModeEnabled, type AuthUserDto } from '../lib/apiClient';
import { persistenceAdapter } from '../lib/supabase';
import {
  approveLeaveAndRevalidate,
  generateMonthlyRoster,
  resolveConflictWithReplacement,
  validateRosterPeriod,
  type LeaveImpactResult,
} from '../engine';

interface RosterContextValue {
  state: RosterDatabaseState;
  loading: boolean;
  persistenceMode: 'api' | 'supabase' | 'local_demo';
  authRequired: boolean;
  currentUser: AuthUserDto | null;
  apiError: string | null;
  clearApiError: () => void;
  loginWithApi: (email: string, password: string) => Promise<void>;
  logoutFromApi: () => Promise<void>;
  selectedMonth: number;
  selectedYear: number;
  selectedScope: 'company' | 'pod';
  selectedPodId: string | null;
  setSelectedPeriod: (month: number, year: number) => void;
  setSelectedScope: (scope: 'company' | 'pod', podId?: string | null) => void;
  activeRosterPeriod: RosterPeriod | null;
  activeAssignments: RosterAssignment[];
  activeConflicts: SchedulingConflict[];
  lastLeaveImpact: LeaveImpactResult | null;
  clearLastLeaveImpact: () => void;

  // Engine Actions
  generateRoster: (
    month: number,
    year: number,
    scope: 'company' | 'pod',
    podId: string | null,
  ) => Promise<RosterGenerationSummary | null>;
  publishRoster: (periodId: string) => Promise<boolean>;
  updateRosterCell: (params: {
    periodId: string;
    employeeId: string;
    date: string;
    status: DayAssignmentStatus;
    allocations: BrandProcessAllocation[];
    overrideReason: string;
  }) => Promise<boolean>;
  approveLeave: (leaveId: string) => Promise<LeaveImpactResult | null>;
  rejectLeave: (leaveId: string) => Promise<boolean>;
  submitLeaveRequest: (
    payload: Omit<LeaveRequest, 'id' | 'status' | 'approvedBy' | 'createdAt' | 'updatedAt'>,
  ) => Promise<boolean>;
  resolveConflict: (
    conflictId: string,
    replacementEmployeeId: string,
    coverAllBrandProcesses?: boolean,
  ) => Promise<boolean>;
  acknowledgeConflict: (conflictId: string, note: string) => Promise<boolean>;

  // Master Data CRUD
  upsertEmployee: (
    employee: Omit<Employee, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
    brandIds: Array<{ brandId: string; roleType: 'dedicated' | 'shared' | 'backup' }>,
    processIds: Array<{ processId: string; brandId: string | null }>,
  ) => Promise<boolean>;
  toggleEmployeeStatus: (employeeId: string) => Promise<boolean>;
  upsertBrand: (
    brand: Omit<Brand, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
    employeeAssignments?: Array<{ employeeId: string; roleType: 'dedicated' | 'shared' | 'backup' }>,
    processAssignments?: Array<{ employeeId: string; processId: string }>,
  ) => Promise<boolean>;
  toggleBrandActive: (brandId: string) => Promise<boolean>;
  upsertProcess: (proc: Omit<Process, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }) => Promise<boolean>;
  upsertPod: (
    pod: Omit<Pod, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
    memberEmployeeIds?: string[],
  ) => Promise<boolean>;
  upsertBrandProcessRule: (
    rule: Omit<BrandProcessRule, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
  ) => Promise<boolean>;
  deleteBrandProcessRule: (ruleId: string) => Promise<boolean>;
  addPublicHoliday: (holiday: Omit<PublicHoliday, 'id' | 'createdAt'>) => Promise<boolean>;
  deletePublicHoliday: (holidayId: string) => Promise<boolean>;
  addAvailabilityOverride: (ov: Omit<EmployeeAvailabilityOverride, 'id' | 'createdAt'>) => Promise<boolean>;
  deleteAvailabilityOverride: (id: string) => Promise<boolean>;
  updateSettings: (settings: Partial<AppSettings>) => Promise<boolean>;
  resetDemoData: () => Promise<void>;
}

const RosterContext = createContext<RosterContextValue | null>(null);

export const RosterProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [state, setState] = useState<RosterDatabaseState>(() => createInitialDatabaseState());
  const [loading, setLoading] = useState(true);
  const [authRequired, setAuthRequired] = useState(false);
  const [currentUser, setCurrentUser] = useState<AuthUserDto | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [selectedMonth, setSelectedMonth] = useState(12);
  const [selectedYear, setSelectedYear] = useState(2026);
  const [selectedScope, setSelectedScopeState] = useState<'company' | 'pod'>('company');
  const [selectedPodId, setSelectedPodId] = useState<string | null>(null);
  const [lastLeaveImpact, setLastLeaveImpact] = useState<LeaveImpactResult | null>(null);
  const refreshSeqRef = useRef(0);

  const clearApiError = useCallback(() => setApiError(null), []);

  const refreshFromApi = useCallback(async (): Promise<RosterDatabaseState | null> => {
    const seq = ++refreshSeqRef.current;
    try {
      const boot = await apiClient.getBootstrap();
      if (seq !== refreshSeqRef.current) {
        return null;
      }
      setState(boot);
      setApiError(null);
      return boot;
    } catch (err) {
      if (seq === refreshSeqRef.current) {
        setApiError(err instanceof Error ? err.message : 'Failed to synchronize with API');
      }
      return null;
    }
  }, []);

  const runApiMutation = useCallback(
    async <T,>(
      fn: () => Promise<T>,
    ): Promise<{ ok: true; data: T } | { ok: false; error: string }> => {
      try {
        setApiError(null);
        const data = await fn();
        await refreshFromApi();
        return { ok: true, data };
      } catch (err) {
        const isConflict = err instanceof ApiError && err.status === 409;
        const msg = isConflict
          ? `${err.message} Latest server state has been reloaded — please review and retry.`
          : err instanceof Error
            ? err.message
            : 'API operation failed';
        if (isConflict) {
          await refreshFromApi();
        }
        setApiError(msg);
        return { ok: false, error: msg };
      }
    },
    [refreshFromApi],
  );

  const loginWithApi = useCallback(async (email: string, password: string) => {
    const res = await apiClient.login(email, password);
    setCurrentUser(res.user);
    const seq = ++refreshSeqRef.current;
    const boot = await apiClient.getBootstrap();
    if (seq === refreshSeqRef.current) {
      setState(boot);
      setSelectedMonth(boot.settings.defaultMonth);
      setSelectedYear(boot.settings.defaultYear);
    }
    setAuthRequired(false);
    setApiError(null);
  }, []);

  const logoutFromApi = useCallback(async () => {
    ++refreshSeqRef.current;
    await apiClient.logout();
    setCurrentUser(null);
    setAuthRequired(true);
  }, []);

  const commitState = useCallback((next: RosterDatabaseState) => {
    setState(next);
    void persistenceAdapter.saveState(next);
  }, []);

  const commitWithRevalidation = useCallback(
    (next: RosterDatabaseState) => {
      if (next.rosterPeriods.length === 0) {
        commitState(next);
        return;
      }
      const nextConflicts: SchedulingConflict[] = [];
      for (const period of next.rosterPeriods) {
        const res = validateRosterPeriod({
          rosterPeriod: period,
          assignments: next.rosterAssignments.filter((a) => a.rosterPeriodId === period.id),
          state: next,
          previousConflicts: next.conflicts,
        });
        nextConflicts.push(...res.conflicts);
      }
      commitState({ ...next, conflicts: nextConflicts });
    },
    [commitState],
  );

  useEffect(() => {
    let active = true;
    if (isApiModeEnabled) {
      apiClient.setOnUnauthorized(() => {
        if (!active) return;
        ++refreshSeqRef.current;
        setCurrentUser(null);
        setAuthRequired(true);
        setApiError('Session expired or revoked. Please sign in again.');
      });
    }
    (async () => {
      if (isApiModeEnabled) {
        const session = await apiClient.tryRefresh();
        if (!active) return;
        if (!session) {
          setAuthRequired(true);
          setLoading(false);
          return;
        }
        setCurrentUser(session.user);
        try {
          const seq = ++refreshSeqRef.current;
          const boot = await apiClient.getBootstrap();
          if (!active || seq !== refreshSeqRef.current) return;
          setState(boot);
          setSelectedMonth(boot.settings.defaultMonth);
          setSelectedYear(boot.settings.defaultYear);
          setAuthRequired(false);
        } catch (err) {
          if (!active) return;
          setApiError(err instanceof Error ? err.message : 'Failed to load initial state from API');
          setAuthRequired(true);
        }
        setLoading(false);
        return;
      }

      const loaded = await persistenceAdapter.loadState();
      if (!active) return;

      // Auto-generate initial December 2026 roster on first launch so all dashboards derive from real schedules
      if (loaded.rosterPeriods.length === 0) {
        const gen = generateMonthlyRoster({
          month: loaded.settings.defaultMonth,
          year: loaded.settings.defaultYear,
          scope: 'company',
          podId: null,
          state: loaded,
        });
        const hydrated: RosterDatabaseState = {
          ...loaded,
          rosterPeriods: [gen.rosterPeriod],
          rosterAssignments: gen.assignments,
          conflicts: gen.conflicts,
          changeLogs: [
            {
              id: `log-init-${Date.now()}`,
              timestamp: new Date().toISOString(),
              actor: 'Scheduling Engine',
              action: 'Initial Monthly Roster Generated',
              details: `Generated ${gen.rosterPeriod.id} with ${gen.stats.coveragePercent}% coverage and ${gen.conflicts.filter((c) => c.severity === 'critical' || c.severity === 'high').length} critical/high conflicts.`,
            },
            ...loaded.changeLogs,
          ],
        };
        await persistenceAdapter.saveState(hydrated);
        if (!active) return;
        setState(hydrated);
        setSelectedMonth(loaded.settings.defaultMonth);
        setSelectedYear(loaded.settings.defaultYear);
      } else {
        setState(loaded);
        setSelectedMonth(loaded.settings.defaultMonth);
        setSelectedYear(loaded.settings.defaultYear);
      }
      setLoading(false);
    })();
    return () => {
      active = false;
      apiClient.setOnUnauthorized(null);
    };
  }, []);

  const setSelectedPeriod = useCallback((month: number, year: number) => {
    setSelectedMonth(month);
    setSelectedYear(year);
  }, []);

  const setSelectedScope = useCallback((scope: 'company' | 'pod', podId: string | null = null) => {
    setSelectedScopeState(scope);
    setSelectedPodId(scope === 'pod' ? podId : null);
  }, []);

  const activeRosterPeriod = useMemo(() => {
    const exact = state.rosterPeriods.find(
      (rp) =>
        rp.month === selectedMonth &&
        rp.year === selectedYear &&
        rp.scope === selectedScope &&
        (selectedScope === 'company' || rp.podId === selectedPodId),
    );
    if (exact) return exact;
    return (
      state.rosterPeriods.find(
        (rp) => rp.month === selectedMonth && rp.year === selectedYear && rp.scope === 'company',
      ) ?? null
    );
  }, [state.rosterPeriods, selectedMonth, selectedYear, selectedScope, selectedPodId]);

  const activeAssignments = useMemo(() => {
    if (!activeRosterPeriod) return [];
    return state.rosterAssignments.filter((a) => a.rosterPeriodId === activeRosterPeriod.id);
  }, [state.rosterAssignments, activeRosterPeriod]);

  const activeConflicts = useMemo(() => {
    if (!activeRosterPeriod) return [];
    return state.conflicts.filter((c) => c.rosterPeriodId === activeRosterPeriod.id);
  }, [state.conflicts, activeRosterPeriod]);

  const generateRoster = useCallback(
    async (
      month: number,
      year: number,
      scope: 'company' | 'pod',
      podId: string | null,
    ): Promise<RosterGenerationSummary | null> => {
      if (isApiModeEnabled) {
        const outcome = await runApiMutation(async () => {
          await apiClient.generateRoster({ month, year, scope, podId });
          setSelectedMonth(month);
          setSelectedYear(year);
          setSelectedScopeState(scope);
          setSelectedPodId(scope === 'pod' ? podId : null);
        });
        return outcome.ok ? generateMonthlyRoster({ month, year, scope, podId, state }) : null;
      }
      const summary = generateMonthlyRoster({ month, year, scope, podId, state });
      const filteredPeriods = state.rosterPeriods.filter((rp) => rp.id !== summary.rosterPeriod.id);
      const filteredAssignments = state.rosterAssignments.filter(
        (a) => a.rosterPeriodId !== summary.rosterPeriod.id,
      );
      const filteredConflicts = state.conflicts.filter(
        (c) => c.rosterPeriodId !== summary.rosterPeriod.id,
      );

      const next: RosterDatabaseState = {
        ...state,
        rosterPeriods: [...filteredPeriods, summary.rosterPeriod],
        rosterAssignments: [...filteredAssignments, ...summary.assignments],
        conflicts: [...filteredConflicts, ...summary.conflicts],
        changeLogs: [
          {
            id: `log-${Date.now()}`,
            timestamp: new Date().toISOString(),
            actor: state.settings.managerName,
            action: 'Roster Generated',
            details: `Generated ${summary.rosterPeriod.id}: ${summary.stats.coveragePercent}% coverage (${summary.stats.coveredSlots}/${summary.stats.totalOperatingSlots} slots), ${summary.stats.criticalConflicts} critical, ${summary.stats.highConflicts} high conflicts.`,
          },
          ...state.changeLogs,
        ],
      };
      commitState(next);
      setSelectedMonth(month);
      setSelectedYear(year);
      setSelectedScopeState(scope);
      setSelectedPodId(scope === 'pod' ? podId : null);
      return summary;
    },
    [state, commitState, runApiMutation],
  );

  const publishRoster = useCallback(
    async (periodId: string): Promise<boolean> => {
      if (isApiModeEnabled) {
        const period = state.rosterPeriods.find((rp) => rp.id === periodId);
        const res = await runApiMutation(() => apiClient.publishRoster(periodId, period?.version));
        return res.ok;
      }
      const nowIso = new Date().toISOString();
      const next: RosterDatabaseState = {
        ...state,
        rosterPeriods: state.rosterPeriods.map((rp) =>
          rp.id === periodId ? { ...rp, status: 'published', publishedAt: nowIso } : rp,
        ),
        changeLogs: [
          {
            id: `log-${Date.now()}`,
            timestamp: nowIso,
            actor: state.settings.managerName,
            action: 'Roster Published',
            details: `Published roster period ${periodId}.`,
          },
          ...state.changeLogs,
        ],
      };
      commitState(next);
      return true;
    },
    [state, commitState, runApiMutation],
  );

  const updateRosterCell = useCallback(
    async (params: {
      periodId: string;
      employeeId: string;
      date: string;
      status: DayAssignmentStatus;
      allocations: BrandProcessAllocation[];
      overrideReason: string;
    }): Promise<boolean> => {
      if (isApiModeEnabled) {
        const period = state.rosterPeriods.find((rp) => rp.id === params.periodId);
        const res = await runApiMutation(() =>
          apiClient.updateRosterCell(params.periodId, {
            employeeId: params.employeeId,
            date: params.date,
            status: params.status,
            allocations: params.status === 'working' ? params.allocations : [],
            overrideReason: params.overrideReason,
            expectedPeriodVersion: period?.version,
          }),
        );
        return res.ok;
      }
      const { periodId, employeeId, date, status, allocations, overrideReason } = params;
      const nowIso = new Date().toISOString();
      const period = state.rosterPeriods.find((rp) => rp.id === periodId);
      if (!period) return false;

      const emp = state.employees.find((e) => e.id === employeeId);
      const exists = state.rosterAssignments.some(
        (a) => a.rosterPeriodId === periodId && a.employeeId === employeeId && a.date === date,
      );

      const updatedAssignments = exists
        ? state.rosterAssignments.map((a) =>
            a.rosterPeriodId === periodId && a.employeeId === employeeId && a.date === date
              ? {
                  ...a,
                  status,
                  allocations: status === 'working' ? allocations : [],
                  isManualOverride: true,
                  overrideReason,
                  updatedAt: nowIso,
                }
              : a,
          )
        : [
            ...state.rosterAssignments,
            {
              id: `ra-${periodId}-${employeeId}-${date}`,
              rosterPeriodId: periodId,
              date,
              employeeId,
              status,
              allocations: status === 'working' ? allocations : [],
              isManualOverride: true,
              overrideReason,
              updatedAt: nowIso,
            },
          ];

      const intermediate: RosterDatabaseState = {
        ...state,
        rosterAssignments: updatedAssignments,
      };
      const validation = validateRosterPeriod({
        rosterPeriod: period,
        assignments: updatedAssignments.filter((a) => a.rosterPeriodId === periodId),
        state: intermediate,
        previousConflicts: state.conflicts,
      });

      const next: RosterDatabaseState = {
        ...intermediate,
        conflicts: [
          ...state.conflicts.filter((c) => c.rosterPeriodId !== periodId),
          ...validation.conflicts,
        ],
        changeLogs: [
          {
            id: `log-${Date.now()}`,
            timestamp: nowIso,
            actor: state.settings.managerName,
            action: 'Manual Roster Edit & Revalidation',
            details: `Updated ${emp?.fullName ?? employeeId} on ${date} to ${status.toUpperCase()} (${allocations.length} allocation(s)). Reason: ${overrideReason || 'Manager adjustment'}.`,
            affectedDate: date,
            affectedEmployeeId: employeeId,
          },
          ...state.changeLogs,
        ],
      };
      commitState(next);
      return true;
    },
    [state, commitState, runApiMutation],
  );

  const approveLeave = useCallback(
    async (leaveId: string): Promise<LeaveImpactResult | null> => {
      if (isApiModeEnabled) {
        const leave = state.leaves.find((l) => l.id === leaveId);
        const outcome = await runApiMutation(async () => {
          const res = await apiClient.approveLeave(
            leaveId,
            activeRosterPeriod?.id ?? null,
            leave?.version,
          );
          const impact: LeaveImpactResult = {
            updatedState: state,
            impactedDates: res.impactedDates,
            droppedAllocations: res.droppedAllocations,
            newConflicts: res.newConflicts,
            allPeriodConflicts: res.conflicts,
            summary: res.summary,
          };
          setLastLeaveImpact(impact);
          return impact;
        });
        return outcome.ok ? outcome.data : null;
      }
      const impact = approveLeaveAndRevalidate({
        leaveId,
        approvedBy: state.settings.managerName,
        rosterPeriodId: activeRosterPeriod?.id ?? null,
        state,
      });
      commitState(impact.updatedState);
      setLastLeaveImpact(impact);
      return impact;
    },
    [state, activeRosterPeriod, commitState, runApiMutation],
  );

  const rejectLeave = useCallback(
    async (leaveId: string): Promise<boolean> => {
      if (isApiModeEnabled) {
        const leave = state.leaves.find((l) => l.id === leaveId);
        const res = await runApiMutation(() => apiClient.rejectLeave(leaveId, leave?.version));
        return res.ok;
      }
      const nowIso = new Date().toISOString();
      const lv = state.leaves.find((l) => l.id === leaveId);
      const emp = state.employees.find((e) => e.id === lv?.employeeId);
      const next: RosterDatabaseState = {
        ...state,
        leaves: state.leaves.map((l) =>
          l.id === leaveId
            ? { ...l, status: 'rejected', approvedBy: state.settings.managerName, updatedAt: nowIso }
            : l,
        ),
        changeLogs: [
          {
            id: `log-${Date.now()}`,
            timestamp: nowIso,
            actor: state.settings.managerName,
            action: 'Leave Request Rejected',
            details: `Rejected ${emp?.fullName ?? 'employee'}'s leave request (${lv?.startDate ?? ''} to ${lv?.endDate ?? ''}).`,
            affectedEmployeeId: lv?.employeeId,
          },
          ...state.changeLogs,
        ],
      };
      commitState(next);
      return true;
    },
    [state, commitState, runApiMutation],
  );

  const submitLeaveRequest = useCallback(
    async (
      payload: Omit<LeaveRequest, 'id' | 'status' | 'approvedBy' | 'createdAt' | 'updatedAt'>,
    ): Promise<boolean> => {
      if (isApiModeEnabled) {
        const res = await runApiMutation(() => apiClient.submitLeave(payload));
        return res.ok;
      }
      const nowIso = new Date().toISOString();
      const emp = state.employees.find((e) => e.id === payload.employeeId);
      const newLeave: LeaveRequest = {
        ...payload,
        id: `lv-${Date.now()}`,
        status: 'pending',
        approvedBy: null,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      const next: RosterDatabaseState = {
        ...state,
        leaves: [newLeave, ...state.leaves],
        changeLogs: [
          {
            id: `log-${Date.now()}`,
            timestamp: nowIso,
            actor: state.settings.managerName,
            action: 'Leave Request Submitted',
            details: `Submitted ${payload.leaveType} leave request for ${emp?.fullName ?? payload.employeeId} (${payload.startDate} to ${payload.endDate}).`,
            affectedDate: payload.startDate,
            affectedEmployeeId: payload.employeeId,
          },
          ...state.changeLogs,
        ],
      };
      commitState(next);
      return true;
    },
    [state, commitState, runApiMutation],
  );

  const resolveConflict = useCallback(
    async (
      conflictId: string,
      replacementEmployeeId: string,
      coverAllBrandProcesses = true,
    ): Promise<boolean> => {
      if (isApiModeEnabled) {
        const conflict = state.conflicts.find((c) => c.id === conflictId);
        const period = state.rosterPeriods.find((rp) => rp.id === conflict?.rosterPeriodId);
        const res = await runApiMutation(() =>
          apiClient.resolveConflict(
            conflictId,
            replacementEmployeeId,
            coverAllBrandProcesses,
            period?.version,
          ),
        );
        return res.ok;
      }
      const next = resolveConflictWithReplacement({
        conflictId,
        replacementEmployeeId,
        coverAllProcessesForBrandOnDate: coverAllBrandProcesses,
        actor: state.settings.managerName,
        state,
      });
      commitState(next);
      return true;
    },
    [state, commitState, runApiMutation],
  );

  const acknowledgeConflict = useCallback(
    async (conflictId: string, note: string): Promise<boolean> => {
      if (isApiModeEnabled) {
        const res = await runApiMutation(() => apiClient.acknowledgeConflict(conflictId, note));
        return res.ok;
      }
      const nowIso = new Date().toISOString();
      const next: RosterDatabaseState = {
        ...state,
        conflicts: state.conflicts.map((c) =>
          c.id === conflictId
            ? { ...c, status: 'acknowledged', resolutionNote: note, resolvedAt: nowIso }
            : c,
        ),
      };
      commitState(next);
      return true;
    },
    [state, commitState, runApiMutation],
  );

  const upsertEmployee = useCallback(
    async (
      employee: Omit<Employee, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
      brandIds: Array<{ brandId: string; roleType: 'dedicated' | 'shared' | 'backup' }>,
      processIds: Array<{ processId: string; brandId: string | null }>,
    ): Promise<boolean> => {
      if (isApiModeEnabled) {
        const res = await runApiMutation(() =>
          apiClient.upsertEmployee(employee, brandIds, processIds),
        );
        return res.ok;
      }
      const nowIso = new Date().toISOString();
      const empId = employee.id || `emp-${Date.now()}`;
      const existing = state.employees.find((e) => e.id === empId);

      const savedEmp: Employee = {
        ...employee,
        id: empId,
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso,
      };

      const nextEmployees = existing
        ? state.employees.map((e) => (e.id === empId ? savedEmp : e))
        : [...state.employees, savedEmp];

      const nextBrandAssignments = [
        ...state.employeeBrandAssignments.filter((ba) => ba.employeeId !== empId),
        ...brandIds.map((b, idx) => ({
          id: `eba-${empId}-${b.brandId}-${idx}`,
          employeeId: empId,
          brandId: b.brandId,
          roleType: b.roleType,
          createdAt: nowIso,
        })),
      ];

      const nextProcessAssignments = [
        ...state.employeeProcessAssignments.filter((pa) => pa.employeeId !== empId),
        ...processIds.map((p, idx) => ({
          id: `epa-${empId}-${p.processId}-${p.brandId ?? 'all'}-${idx}`,
          employeeId: empId,
          processId: p.processId,
          brandId: p.brandId,
          createdAt: nowIso,
        })),
      ];

      commitWithRevalidation({
        ...state,
        employees: nextEmployees,
        employeeBrandAssignments: nextBrandAssignments,
        employeeProcessAssignments: nextProcessAssignments,
        changeLogs: [
          {
            id: `log-${Date.now()}`,
            timestamp: nowIso,
            actor: state.settings.managerName,
            action: existing ? 'Employee Updated' : 'Employee Added',
            details: `${existing ? 'Updated' : 'Created'} employee ${savedEmp.fullName} (${savedEmp.employeeCode}).`,
            affectedEmployeeId: empId,
          },
          ...state.changeLogs,
        ],
      });
      return true;
    },
    [state, commitWithRevalidation, runApiMutation],
  );

  const toggleEmployeeStatus = useCallback(
    async (employeeId: string): Promise<boolean> => {
      const emp = state.employees.find((e) => e.id === employeeId);
      if (!emp) return false;
      const nextStatus = emp.employmentStatus === 'inactive' ? 'active' : 'inactive';
      if (isApiModeEnabled) {
        const res = await runApiMutation(() =>
          apiClient.patchEmployeeStatus(employeeId, nextStatus),
        );
        return res.ok;
      }
      const nowIso = new Date().toISOString();
      commitWithRevalidation({
        ...state,
        employees: state.employees.map((e) =>
          e.id === employeeId ? { ...e, employmentStatus: nextStatus, updatedAt: nowIso } : e,
        ),
        changeLogs: [
          {
            id: `log-${Date.now()}`,
            timestamp: nowIso,
            actor: state.settings.managerName,
            action: nextStatus === 'inactive' ? 'Employee Deactivated' : 'Employee Reactivated',
            details: `Changed ${emp.fullName} status to ${nextStatus}.`,
            affectedEmployeeId: employeeId,
          },
          ...state.changeLogs,
        ],
      });
      return true;
    },
    [state, commitWithRevalidation, runApiMutation],
  );

  const upsertBrand = useCallback(
    async (
      brand: Omit<Brand, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
      employeeAssignments?: Array<{ employeeId: string; roleType: 'dedicated' | 'shared' | 'backup' }>,
      processAssignments?: Array<{ employeeId: string; processId: string }>,
    ): Promise<boolean> => {
      if (isApiModeEnabled) {
        const res = await runApiMutation(() =>
          apiClient.upsertBrand(brand, employeeAssignments, processAssignments),
        );
        return res.ok;
      }
      const nowIso = new Date().toISOString();
      const brandId = brand.id || `brand-${Date.now()}`;
      const existing = state.brands.find((b) => b.id === brandId);
      const savedBrand: Brand = {
        ...brand,
        id: brandId,
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso,
      };

      const nextBrands = existing
        ? state.brands.map((b) => (b.id === brandId ? savedBrand : b))
        : [...state.brands, savedBrand];

      let nextEba = state.employeeBrandAssignments;
      if (employeeAssignments) {
        nextEba = [
          ...state.employeeBrandAssignments.filter((ba) => ba.brandId !== brandId),
          ...employeeAssignments.map((ea, idx) => ({
            id: `eba-${ea.employeeId}-${brandId}-${idx}`,
            employeeId: ea.employeeId,
            brandId,
            roleType: ea.roleType,
            createdAt: nowIso,
          })),
        ];
      }

      let nextEpa = state.employeeProcessAssignments;
      if (processAssignments) {
        nextEpa = [
          ...state.employeeProcessAssignments.filter((pa) => pa.brandId !== brandId),
          ...processAssignments.map((pa, idx) => ({
            id: `epa-${pa.employeeId}-${pa.processId}-${brandId}-${idx}`,
            employeeId: pa.employeeId,
            processId: pa.processId,
            brandId,
            createdAt: nowIso,
          })),
        ];
      }

      commitWithRevalidation({
        ...state,
        brands: nextBrands,
        employeeBrandAssignments: nextEba,
        employeeProcessAssignments: nextEpa,
        changeLogs: [
          {
            id: `log-${Date.now()}`,
            timestamp: nowIso,
            actor: state.settings.managerName,
            action: existing ? 'Brand Updated' : 'Brand Created',
            details: `${existing ? 'Updated' : 'Added'} brand ${savedBrand.name} (${savedBrand.brandCode}).`,
            affectedBrandId: brandId,
          },
          ...state.changeLogs,
        ],
      });
      return true;
    },
    [state, commitWithRevalidation, runApiMutation],
  );

  const toggleBrandActive = useCallback(
    async (brandId: string): Promise<boolean> => {
      if (isApiModeEnabled) {
        const brand = state.brands.find((b) => b.id === brandId);
        if (!brand) return false;
        const res = await runApiMutation(() => apiClient.patchBrandActive(brandId, !brand.isActive));
        return res.ok;
      }
      const nowIso = new Date().toISOString();
      commitWithRevalidation({
        ...state,
        brands: state.brands.map((b) =>
          b.id === brandId ? { ...b, isActive: !b.isActive, updatedAt: nowIso } : b,
        ),
      });
      return true;
    },
    [state, commitWithRevalidation, runApiMutation],
  );

  const upsertProcess = useCallback(
    async (proc: Omit<Process, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }): Promise<boolean> => {
      if (isApiModeEnabled) {
        const res = await runApiMutation(() => apiClient.upsertProcess(proc));
        return res.ok;
      }
      const nowIso = new Date().toISOString();
      const procId = proc.id || `proc-${Date.now()}`;
      const existing = state.processes.find((p) => p.id === procId);
      const saved: Process = {
        ...proc,
        id: procId,
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso,
      };
      commitWithRevalidation({
        ...state,
        processes: existing
          ? state.processes.map((p) => (p.id === procId ? saved : p))
          : [...state.processes, saved],
      });
      return true;
    },
    [state, commitWithRevalidation, runApiMutation],
  );

  const upsertPod = useCallback(
    async (
      pod: Omit<Pod, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
      memberEmployeeIds?: string[],
    ): Promise<boolean> => {
      if (isApiModeEnabled) {
        const res = await runApiMutation(() => apiClient.upsertPod(pod, memberEmployeeIds));
        return res.ok;
      }
      const nowIso = new Date().toISOString();
      const podId = pod.id || `pod-${Date.now()}`;
      const existing = state.pods.find((p) => p.id === podId);
      const saved: Pod = {
        ...pod,
        id: podId,
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso,
      };
      const nextPods = existing
        ? state.pods.map((p) => (p.id === podId ? saved : p))
        : [...state.pods, saved];

      let nextEmployees = state.employees;
      if (memberEmployeeIds) {
        const memberSet = new Set(memberEmployeeIds);
        if (saved.leadEmployeeId) memberSet.add(saved.leadEmployeeId);
        nextEmployees = state.employees.map((e) => {
          if (memberSet.has(e.id)) return { ...e, podId, updatedAt: nowIso };
          if (e.podId === podId && !memberSet.has(e.id)) return { ...e, podId: null, updatedAt: nowIso };
          return e;
        });
      }

      commitState({
        ...state,
        pods: nextPods,
        employees: nextEmployees,
        changeLogs: [
          {
            id: `log-${Date.now()}`,
            timestamp: nowIso,
            actor: state.settings.managerName,
            action: existing ? 'Pod Updated' : 'Pod Created',
            details: `${existing ? 'Updated' : 'Created'} operational pod ${saved.name}.`,
          },
          ...state.changeLogs,
        ],
      });
      return true;
    },
    [state, commitState, runApiMutation],
  );

  const upsertBrandProcessRule = useCallback(
    async (
      rule: Omit<BrandProcessRule, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
    ): Promise<boolean> => {
      if (isApiModeEnabled) {
        const res = await runApiMutation(() => apiClient.upsertWorkingRule(rule));
        return res.ok;
      }
      const nowIso = new Date().toISOString();
      const existing = state.brandProcessRules.find(
        (r) =>
          (rule.id && r.id === rule.id) ||
          (r.brandId === rule.brandId && r.processId === rule.processId),
      );
      const saved: BrandProcessRule = {
        ...rule,
        id: existing?.id ?? rule.id ?? `bpr-${Date.now()}`,
        createdAt: existing?.createdAt ?? nowIso,
        updatedAt: nowIso,
      };
      commitWithRevalidation({
        ...state,
        brandProcessRules: existing
          ? state.brandProcessRules.map((r) => (r.id === saved.id ? saved : r))
          : [...state.brandProcessRules, saved],
      });
      return true;
    },
    [state, commitWithRevalidation, runApiMutation],
  );

  const deleteBrandProcessRule = useCallback(
    async (ruleId: string): Promise<boolean> => {
      if (isApiModeEnabled) {
        const res = await runApiMutation(() => apiClient.deleteWorkingRule(ruleId));
        return res.ok;
      }
      commitWithRevalidation({
        ...state,
        brandProcessRules: state.brandProcessRules.filter((r) => r.id !== ruleId),
      });
      return true;
    },
    [state, commitWithRevalidation, runApiMutation],
  );

  const addPublicHoliday = useCallback(
    async (holiday: Omit<PublicHoliday, 'id' | 'createdAt'>): Promise<boolean> => {
      if (isApiModeEnabled) {
        const res = await runApiMutation(() => apiClient.createHoliday(holiday));
        return res.ok;
      }
      const nowIso = new Date().toISOString();
      commitWithRevalidation({
        ...state,
        publicHolidays: [
          ...state.publicHolidays,
          { ...holiday, id: `hol-${Date.now()}`, createdAt: nowIso },
        ].sort((a, b) => a.date.localeCompare(b.date)),
      });
      return true;
    },
    [state, commitWithRevalidation, runApiMutation],
  );

  const deletePublicHoliday = useCallback(
    async (holidayId: string): Promise<boolean> => {
      if (isApiModeEnabled) {
        const res = await runApiMutation(() => apiClient.deleteHoliday(holidayId));
        return res.ok;
      }
      commitWithRevalidation({
        ...state,
        publicHolidays: state.publicHolidays.filter((h) => h.id !== holidayId),
      });
      return true;
    },
    [state, commitWithRevalidation, runApiMutation],
  );

  const addAvailabilityOverride = useCallback(
    async (ov: Omit<EmployeeAvailabilityOverride, 'id' | 'createdAt'>): Promise<boolean> => {
      if (isApiModeEnabled) {
        const res = await runApiMutation(() => apiClient.upsertAvailability(ov));
        return res.ok;
      }
      const nowIso = new Date().toISOString();
      commitWithRevalidation({
        ...state,
        availabilityOverrides: [
          ...state.availabilityOverrides.filter(
            (x) => !(x.employeeId === ov.employeeId && x.date === ov.date),
          ),
          { ...ov, id: `av-${Date.now()}`, createdAt: nowIso },
        ],
      });
      return true;
    },
    [state, commitWithRevalidation, runApiMutation],
  );

  const deleteAvailabilityOverride = useCallback(
    async (id: string): Promise<boolean> => {
      if (isApiModeEnabled) {
        const res = await runApiMutation(() => apiClient.deleteAvailability(id));
        return res.ok;
      }
      commitWithRevalidation({
        ...state,
        availabilityOverrides: state.availabilityOverrides.filter((x) => x.id !== id),
      });
      return true;
    },
    [state, commitWithRevalidation, runApiMutation],
  );

  const updateSettings = useCallback(
    async (patch: Partial<AppSettings>): Promise<boolean> => {
      if (isApiModeEnabled) {
        const res = await runApiMutation(() => apiClient.updateSettings(patch));
        return res.ok;
      }
      commitWithRevalidation({
        ...state,
        settings: { ...state.settings, ...patch },
      });
      return true;
    },
    [state, commitWithRevalidation, runApiMutation],
  );

  const resetDemoData = useCallback(async () => {
    if (isApiModeEnabled) {
      await refreshFromApi();
      return;
    }
    const seed = await persistenceAdapter.resetToSeed();
    const gen = generateMonthlyRoster({
      month: seed.settings.defaultMonth,
      year: seed.settings.defaultYear,
      scope: 'company',
      podId: null,
      state: seed,
    });
    const hydrated: RosterDatabaseState = {
      ...seed,
      rosterPeriods: [gen.rosterPeriod],
      rosterAssignments: gen.assignments,
      conflicts: gen.conflicts,
    };
    await persistenceAdapter.saveState(hydrated);
    setState(hydrated);
    setSelectedMonth(seed.settings.defaultMonth);
    setSelectedYear(seed.settings.defaultYear);
    setLastLeaveImpact(null);
  }, [refreshFromApi]);

  const value: RosterContextValue = {
    state,
    loading,
    persistenceMode: isApiModeEnabled ? 'api' : persistenceAdapter.mode,
    authRequired,
    currentUser,
    apiError,
    clearApiError,
    loginWithApi,
    logoutFromApi,
    selectedMonth,
    selectedYear,
    selectedScope,
    selectedPodId,
    setSelectedPeriod,
    setSelectedScope,
    activeRosterPeriod,
    activeAssignments,
    activeConflicts,
    lastLeaveImpact,
    clearLastLeaveImpact: () => setLastLeaveImpact(null),
    generateRoster,
    publishRoster,
    updateRosterCell,
    approveLeave,
    rejectLeave,
    submitLeaveRequest,
    resolveConflict,
    acknowledgeConflict,
    upsertEmployee,
    toggleEmployeeStatus,
    upsertBrand,
    toggleBrandActive,
    upsertProcess,
    upsertPod,
    upsertBrandProcessRule,
    deleteBrandProcessRule,
    addPublicHoliday,
    deletePublicHoliday,
    addAvailabilityOverride,
    deleteAvailabilityOverride,
    updateSettings,
    resetDemoData,
  };

  return <RosterContext.Provider value={value}>{children}</RosterContext.Provider>;
};

export function useRoster(): RosterContextValue {
  const ctx = useContext(RosterContext);
  if (!ctx) throw new Error('useRoster must be used inside RosterProvider');
  return ctx;
}
