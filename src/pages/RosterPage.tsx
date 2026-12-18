import React, { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Cpu,
  Download,
  Play,
  Send,
  User,
  Users,
} from 'lucide-react';
import { useRoster } from '../context/RosterContext';
import type {
  BrandProcessAllocation,
  DayAssignmentStatus,
  RosterAssignment,
} from '../types/roster';
import {
  buildHolidayMap,
  getDayOfWeek,
  getMonthDates,
  getMonthLabel,
  getWeekdayLong,
  getWeekdayShort,
  validateRosterPeriod,
} from '../engine';
import { ModalDialog } from '../components/ui/ModalDialog';
import { CalendarBadge, DayStatusBadge, RosterStatusBadge } from '../components/ui/StatusBadge';
import { downloadCsv } from '../utils/csvExport';

type RosterViewTab = 'company' | 'pod' | 'brand' | 'process' | 'employee';

export const RosterPage: React.FC = () => {
  const {
    state,
    selectedMonth,
    selectedYear,
    selectedScope,
    selectedPodId,
    activeRosterPeriod,
    activeAssignments,
    activeConflicts,
    generateRoster,
    publishRoster,
    updateRosterCell,
    approveLeave,
    lastLeaveImpact,
    apiError,
  } = useRoster();

  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = (searchParams.get('view') as RosterViewTab) || 'company';
  const [activeTab, setActiveTab] = useState<RosterViewTab>(initialTab);

  const [podFilter, setPodFilter] = useState<string>(searchParams.get('podId') || 'all');
  const [brandFilter, setBrandFilter] = useState<string>('all');
  const [processFilter, setProcessFilter] = useState<string>(state.processes[0]?.id ?? 'proc-cs');
  const [empFilter, setEmpFilter] = useState<string>(state.employees[1]?.id ?? state.employees[0]?.id ?? '');
  const [genScope, setGenScope] = useState<'company' | 'pod'>(selectedScope);
  const [genPodId, setGenPodId] = useState<string>(selectedPodId || state.pods[0]?.id || '');

  // Cell edit modal state
  const [generating, setGenerating] = useState(false);
  const [busyRosterAction, setBusyRosterAction] = useState<'approve' | 'publish' | null>(null);
  const [savingCell, setSavingCell] = useState(false);
  const [cellError, setCellError] = useState(false);
  const [editTarget, setEditTarget] = useState<{
    employeeId: string;
    date: string;
    assignment: RosterAssignment | undefined;
  } | null>(null);
  const [editStatus, setEditStatus] = useState<DayAssignmentStatus>('working');
  const [editAllocations, setEditAllocations] = useState<BrandProcessAllocation[]>([]);
  const [editReason, setEditReason] = useState('');

  useEffect(() => {
    const v = searchParams.get('view') as RosterViewTab | null;
    if (v && ['company', 'pod', 'brand', 'process', 'employee'].includes(v)) {
      setActiveTab(v);
    }
    const p = searchParams.get('podId');
    if (p) setPodFilter(p);
  }, [searchParams]);

  const dates = useMemo(
    () => getMonthDates(selectedYear, selectedMonth),
    [selectedYear, selectedMonth],
  );
  const holidayMap = useMemo(() => buildHolidayMap(state.publicHolidays), [state.publicHolidays]);

  const validation = useMemo(() => {
    if (!activeRosterPeriod) return null;
    return validateRosterPeriod({
      rosterPeriod: activeRosterPeriod,
      assignments: activeAssignments,
      state,
    });
  }, [activeRosterPeriod, activeAssignments, state]);

  const assignmentLookup = useMemo(() => {
    const map = new Map<string, RosterAssignment>();
    for (const a of activeAssignments) {
      map.set(`${a.employeeId}:${a.date}`, a);
    }
    return map;
  }, [activeAssignments]);

  const conflictDatesByEmp = useMemo(() => {
    const set = new Set<string>();
    for (const c of activeConflicts) {
      if (c.status === 'open' && c.employeeId) {
        set.add(`${c.employeeId}:${c.date}`);
      }
    }
    return set;
  }, [activeConflicts]);

  const conflictDatesSet = useMemo(() => {
    const set = new Set<string>();
    for (const c of activeConflicts) {
      if (c.status === 'open' && (c.severity === 'critical' || c.severity === 'high')) {
        set.add(c.date);
      }
    }
    return set;
  }, [activeConflicts]);

  const filteredEmployees = useMemo(() => {
    return state.employees
      .filter((e) => {
        if (e.employmentStatus === 'inactive') return false;
        if (podFilter !== 'all' && e.podId !== podFilter) return false;
        if (brandFilter !== 'all') {
          const hasBrand = state.employeeBrandAssignments.some(
            (ba) => ba.employeeId === e.id && ba.brandId === brandFilter,
          );
          if (!hasBrand) return false;
        }
        return true;
      })
      .sort((a, b) => a.employeeCode.localeCompare(b.employeeCode));
  }, [state.employees, state.employeeBrandAssignments, podFilter, brandFilter]);

  const openCellEditor = (employeeId: string, date: string) => {
    if (!activeRosterPeriod) return;
    const existing = assignmentLookup.get(`${employeeId}:${date}`);
    setCellError(false);
    setEditTarget({ employeeId, date, assignment: existing });
    setEditStatus(existing?.status ?? 'working');
    setEditAllocations(existing?.allocations ?? []);
    setEditReason(existing?.overrideReason ?? '');
  };

  const handleSaveCell = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget || !activeRosterPeriod) return;
    setSavingCell(true);
    setCellError(false);
    try {
      const ok = await updateRosterCell({
        periodId: activeRosterPeriod.id,
        employeeId: editTarget.employeeId,
        date: editTarget.date,
        status: editStatus,
        allocations: editStatus === 'working' ? editAllocations : [],
        overrideReason: editReason.trim() || 'Manual roster adjustment',
      });
      if (ok) {
        setEditTarget(null);
      } else {
        setCellError(true);
      }
    } finally {
      setSavingCell(false);
    }
  };

  const toggleEditAllocation = (brandId: string, processId: string) => {
    setEditAllocations((prev) => {
      const exists = prev.some((x) => x.brandId === brandId && x.processId === processId);
      if (exists) {
        return prev.filter((x) => !(x.brandId === brandId && x.processId === processId));
      }
      return [...prev, { brandId, processId }];
    });
  };

  const handleExportCsv = () => {
    const headers = ['Employee ID', 'Employee Name', 'Pod', ...dates];
    const rows = filteredEmployees.map((emp) => {
      const podName = state.pods.find((p) => p.id === emp.podId)?.name ?? '';
      const cells = dates.map((d) => {
        const a = assignmentLookup.get(`${emp.id}:${d}`);
        if (!a) return 'UNASSIGNED';
        if (a.status !== 'working') return a.status.toUpperCase();
        if (a.allocations.length === 0) return 'WORKING (STANDBY)';
        return a.allocations
          .map((al) => {
            const b = state.brands.find((x) => x.id === al.brandId)?.brandCode ?? al.brandId;
            const p = state.processes.find((x) => x.id === al.processId)?.code ?? al.processId;
            return `${b}:${p}`;
          })
          .join(' | ');
      });
      return [emp.employeeCode, emp.fullName, podName, ...cells];
    });
    downloadCsv(`datastraw-roster-${selectedYear}-${String(selectedMonth).padStart(2, '0')}.csv`, headers, rows);
  };

  // Pending Rahul demo leave (Section 14)
  const rahulPendingLeave = state.leaves.find(
    (l) => l.id === 'lv-005' && l.status === 'pending',
  );

  const openCriticalCount = activeConflicts.filter(
    (c) => c.status === 'open' && (c.severity === 'critical' || c.severity === 'high'),
  ).length;
  const openMediumCount = activeConflicts.filter(
    (c) => c.status === 'open' && c.severity === 'medium',
  ).length;

  const cellColors = (status: DayAssignmentStatus | undefined, hasConflict: boolean) => {
    if (hasConflict) return 'bg-rose-50 text-rose-800 ring-1 ring-inset ring-rose-400';
    switch (status) {
      case 'working':
        return 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100';
      case 'weekly_off':
        return 'bg-slate-100 text-slate-500 hover:bg-slate-200';
      case 'leave':
      case 'comp_off':
        return 'bg-amber-50 text-amber-800 hover:bg-amber-100';
      case 'public_holiday':
        return 'bg-violet-50 text-violet-800 hover:bg-violet-100';
      default:
        return 'bg-rose-50 text-rose-700';
    }
  };

  const cellShortLabel = (a: RosterAssignment | undefined) => {
    if (!a) return '—';
    switch (a.status) {
      case 'working':
        return a.allocations.length > 0 ? `W·${a.allocations.length}` : 'W';
      case 'weekly_off':
        return 'WO';
      case 'leave':
        return 'LV';
      case 'comp_off':
        return 'CO';
      case 'public_holiday':
        return 'PH';
      default:
        return 'UA';
    }
  };

  const setTab = (tab: RosterViewTab) => {
    setActiveTab(tab);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('view', tab);
      return next;
    });
  };

  const selectedEmployeeObj = state.employees.find((e) => e.id === empFilter) ?? state.employees[0];

  return (
    <div className="space-y-4">
      {/* Generation & Actions Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="text-xs font-semibold text-slate-900">
            {getMonthLabel(selectedYear, selectedMonth)}
          </div>
          {activeRosterPeriod && (
            <RosterStatusBadge
              status={activeRosterPeriod.status}
              criticalHighCount={openCriticalCount}
              mediumCount={openMediumCount}
            />
          )}
          <select
            value={genScope}
            onChange={(e) => setGenScope(e.target.value as 'company' | 'pod')}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="company">Scope: All Pods (Company)</option>
            <option value="pod">Scope: Single Pod</option>
          </select>
          {genScope === 'pod' && (
            <select
              value={genPodId}
              onChange={(e) => setGenPodId(e.target.value)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
            >
              {state.pods.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            disabled={generating}
            onClick={async () => {
              setGenerating(true);
              try {
                await generateRoster(
                  selectedMonth,
                  selectedYear,
                  genScope,
                  genScope === 'pod' ? genPodId : null,
                );
              } finally {
                setGenerating(false);
              }
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            <Play className="h-3.5 w-3.5" />
            {generating
              ? 'Generating...'
              : activeRosterPeriod
                ? 'Regenerate Roster'
                : 'Generate Roster'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {rahulPendingLeave && activeRosterPeriod && (
            <button
              type="button"
              disabled={busyRosterAction !== null}
              onClick={async () => {
                setBusyRosterAction('approve');
                try {
                  await approveLeave(rahulPendingLeave.id);
                } finally {
                  setBusyRosterAction(null);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900 hover:bg-amber-100 disabled:opacity-60"
            >
              <AlertTriangle className="h-3.5 w-3.5 text-amber-600" />
              {busyRosterAction === 'approve'
                ? 'Approving...'
                : "Demo: Approve Rahul's Leave (Dec 22–23)"}
            </button>
          )}
          {activeRosterPeriod && activeRosterPeriod.status !== 'published' && (
            <button
              type="button"
              disabled={busyRosterAction !== null}
              onClick={async () => {
                setBusyRosterAction('publish');
                try {
                  await publishRoster(activeRosterPeriod.id);
                } finally {
                  setBusyRosterAction(null);
                }
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              <Send className="h-3.5 w-3.5" />{' '}
              {busyRosterAction === 'publish' ? 'Publishing...' : 'Publish Roster'}
            </button>
          )}
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" /> Export CSV
          </button>
        </div>
      </div>

      {/* Post-Generation Leave Impact Notification */}
      {lastLeaveImpact && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs">
          <div className="flex items-center gap-2 text-rose-900">
            <AlertTriangle className="h-4 w-4 shrink-0 text-rose-600" />
            <span>{lastLeaveImpact.summary}</span>
          </div>
          <Link
            to="/conflicts"
            className="rounded-lg bg-rose-600 px-3 py-1 text-[11px] font-medium text-white hover:bg-rose-700"
          >
            Resolve Impacted Shifts ({openCriticalCount})
          </Link>
        </div>
      )}

      {/* Five View Tabs + Filters + Color Legend */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: 'company', label: 'Company-wide', icon: Users },
              { id: 'pod', label: 'Pod-wise', icon: Users },
              { id: 'brand', label: 'Brand-wise', icon: Building2 },
              { id: 'process', label: 'Process-wise', icon: Cpu },
              { id: 'employee', label: 'Employee-wise', icon: User },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setTab(tab.id)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                  activeTab === tab.id
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Visual Color Legend */}
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700 border border-emerald-200">
            W Working
          </span>
          <span className="inline-flex items-center gap-1 rounded bg-slate-100 px-2 py-0.5 font-medium text-slate-600 border border-slate-200">
            WO Weekly Off
          </span>
          <span className="inline-flex items-center gap-1 rounded bg-amber-50 px-2 py-0.5 font-medium text-amber-700 border border-amber-200">
            LV Leave / CO
          </span>
          <span className="inline-flex items-center gap-1 rounded bg-violet-50 px-2 py-0.5 font-medium text-violet-700 border border-violet-200">
            PH Holiday
          </span>
          <span className="inline-flex items-center gap-1 rounded bg-rose-50 px-2 py-0.5 font-medium text-rose-700 border border-rose-200">
            Conflict ({openCriticalCount})
          </span>
        </div>
      </div>

      {!activeRosterPeriod ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center text-xs text-slate-500">
          No roster generated yet for {getMonthLabel(selectedYear, selectedMonth)}. Click{' '}
          <span className="font-semibold text-indigo-600">Generate Roster</span> above to create it.
        </div>
      ) : (
        <>
          {/* VIEW A: COMPANY-WIDE GRID */}
          {activeTab === 'company' && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2.5 text-xs">
                <select
                  value={podFilter}
                  onChange={(e) => setPodFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
                >
                  <option value="all">Filter Pod: All Pods</option>
                  {state.pods.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <select
                  value={brandFilter}
                  onChange={(e) => setBrandFilter(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5"
                >
                  <option value="all">Filter Brand: All Brands</option>
                  {state.brands.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
                <span className="text-slate-500">
                  Click any schedule cell to manually edit status or brand/process allocations.
                </span>
              </div>

              <div
                tabIndex={0}
                role="region"
                aria-label="Company-wide monthly roster grid"
                className="table-wrapper max-h-[68vh] rounded-xl border border-slate-200 bg-white"
              >
                <table className="roster-grid-table w-full text-left text-[11px]">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-600">
                      <th className="sticky-col min-w-48 border-r border-slate-200 px-3 py-2 font-semibold">
                        Employee ({filteredEmployees.length})
                      </th>
                      {dates.map((d) => {
                        const dow = getDayOfWeek(d);
                        const isHol = holidayMap.has(d);
                        const hasConflict = conflictDatesSet.has(d);
                        return (
                          <th
                            key={d}
                            className={`min-w-10 border-r border-slate-100 px-1 py-1.5 text-center ${
                              isHol
                                ? 'bg-violet-50 text-violet-700'
                                : dow === 0
                                ? 'bg-slate-100 text-slate-500'
                                : ''
                            }`}
                            title={isHol ? holidayMap.get(d)?.name : d}
                          >
                            <div className="font-mono-code font-semibold">{d.slice(8)}</div>
                            <div className="text-[9px] uppercase">{getWeekdayShort(dow)}</div>
                            {hasConflict && (
                              <div className="mx-auto mt-0.5 h-1.5 w-1.5 rounded-full bg-rose-600" />
                            )}
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {/* Daily Working Headcount Summary Row */}
                    <tr className="bg-slate-50 font-medium text-slate-700">
                      <th className="sticky-col border-r border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px]">
                        Daily Working Headcount
                      </th>
                      {dates.map((d) => {
                        const working = filteredEmployees.filter(
                          (emp) => assignmentLookup.get(`${emp.id}:${d}`)?.status === 'working',
                        ).length;
                        return (
                          <td
                            key={d}
                            className="border-r border-slate-100 px-1 py-1.5 text-center font-mono-code text-[10px]"
                          >
                            {working}
                          </td>
                        );
                      })}
                    </tr>

                    {filteredEmployees.map((emp) => (
                      <tr key={emp.id} className="hover:bg-slate-50/70">
                        <th className="sticky-col border-r border-slate-200 px-3 py-1.5 text-left font-normal">
                          <div className="font-semibold text-slate-900 truncate max-w-44">
                            {emp.fullName}
                          </div>
                          <div className="text-[10px] text-slate-500">{emp.employeeCode}</div>
                        </th>
                        {dates.map((d) => {
                          const a = assignmentLookup.get(`${emp.id}:${d}`);
                          const hasConf = conflictDatesByEmp.has(`${emp.id}:${d}`);
                          return (
                            <td key={d} className="border-r border-slate-100 p-0.5 text-center">
                              <button
                                type="button"
                                onClick={() => openCellEditor(emp.id, d)}
                                title={`${emp.fullName} • ${d} • ${a?.status ?? 'unassigned'}`}
                                className={`w-full rounded py-1 font-mono-code text-[10px] font-semibold transition-colors ${cellColors(
                                  a?.status,
                                  hasConf,
                                )}`}
                              >
                                {cellShortLabel(a)}
                              </button>
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* VIEW B: POD-WISE VIEW */}
          {activeTab === 'pod' && (
            <div className="space-y-4">
              {state.pods
                .filter((p) => podFilter === 'all' || p.id === podFilter)
                .map((pod) => {
                  const lead = state.employees.find((e) => e.id === pod.leadEmployeeId);
                  const members = state.employees.filter(
                    (e) => e.podId === pod.id && e.employmentStatus !== 'inactive',
                  );
                  const podBrands = state.brands.filter((b) => b.podId === pod.id && b.isActive);
                  const brandIds = new Set(podBrands.map((b) => b.id));
                  const podCells =
                    validation?.coverageMatrix.filter(
                      (c) => c.isOperating && brandIds.has(c.brandId),
                    ) ?? [];
                  const covPct =
                    podCells.length > 0
                      ? Math.round(
                          (podCells.filter((c) => c.status === 'covered').length /
                            podCells.length) *
                            1000,
                        ) / 10
                      : 100;

                  return (
                    <div
                      key={pod.id}
                      className="rounded-xl border border-slate-200 bg-white overflow-hidden"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3">
                        <div className="flex items-center gap-2.5">
                          <span
                            className="h-3 w-3 rounded-full"
                            style={{ backgroundColor: pod.color }}
                          />
                          <div>
                            <h3 className="text-xs font-semibold text-slate-900">{pod.name}</h3>
                            <p className="text-[11px] text-slate-500">
                              Pod Lead: {lead?.fullName ?? 'Unassigned'} • {members.length} active
                              members • {podBrands.length} brands
                            </p>
                          </div>
                        </div>
                        <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
                          {covPct}% Pod Coverage
                        </span>
                      </div>

                      <div
                        tabIndex={0}
                        role="region"
                        aria-label={`${pod.name} schedule`}
                        className="table-wrapper"
                      >
                        <table className="roster-grid-table w-full text-left text-[11px]">
                          <thead>
                            <tr className="border-b border-slate-200 text-slate-500">
                              <th className="sticky-col min-w-44 border-r border-slate-200 px-3 py-1.5">
                                Member
                              </th>
                              {dates.map((d) => (
                                <th
                                  key={d}
                                  className="min-w-8 border-r border-slate-100 px-1 py-1 text-center font-mono-code"
                                >
                                  {d.slice(8)}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {members.map((emp) => (
                              <tr key={emp.id}>
                                <th className="sticky-col border-r border-slate-200 px-3 py-1.5 font-medium text-slate-800">
                                  {emp.fullName}
                                  {emp.id === pod.leadEmployeeId && (
                                    <span className="ml-1 text-[10px] text-indigo-600">(Lead)</span>
                                  )}
                                </th>
                                {dates.map((d) => {
                                  const a = assignmentLookup.get(`${emp.id}:${d}`);
                                  const hasConf = conflictDatesByEmp.has(`${emp.id}:${d}`);
                                  return (
                                    <td key={d} className="border-r border-slate-100 p-0.5 text-center">
                                      <button
                                        type="button"
                                        onClick={() => openCellEditor(emp.id, d)}
                                        className={`w-full rounded py-1 font-mono-code text-[10px] font-semibold ${cellColors(
                                          a?.status,
                                          hasConf,
                                        )}`}
                                      >
                                        {cellShortLabel(a)}
                                      </button>
                                    </td>
                                  );
                                })}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })}
            </div>
          )}

          {/* VIEW C: BRAND-WISE VIEW */}
          {activeTab === 'brand' && (
            <div className="space-y-4">
              {state.brands
                .filter((b) => b.isActive && (brandFilter === 'all' || b.id === brandFilter))
                .map((brand) => {
                  const rules = state.brandProcessRules.filter(
                    (r) => r.brandId === brand.id && r.isActive,
                  );
                  const assignedEmps = state.employeeBrandAssignments
                    .filter((ba) => ba.brandId === brand.id)
                    .map((ba) => ({
                      emp: state.employees.find((e) => e.id === ba.employeeId),
                      roleType: ba.roleType,
                    }));

                  return (
                    <div
                      key={brand.id}
                      className="rounded-xl border border-slate-200 bg-white overflow-hidden"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50 px-4 py-3">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-mono-code text-[11px] font-semibold text-slate-500">
                              {brand.brandCode}
                            </span>
                            <h3 className="text-xs font-semibold text-slate-900">{brand.name}</h3>
                          </div>
                          <div className="mt-1 flex flex-wrap gap-1.5 text-[11px] text-slate-600">
                            <span>Assigned:</span>
                            {assignedEmps.map(({ emp, roleType }, idx) => (
                              <span
                                key={idx}
                                className="rounded bg-white px-1.5 py-0.5 border border-slate-200"
                              >
                                {emp?.fullName} ({roleType})
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>

                      <div
                        tabIndex={0}
                        role="region"
                        aria-label={`${brand.name} daily process coverage`}
                        className="table-wrapper"
                      >
                        <table className="roster-grid-table w-full text-left text-[11px]">
                          <thead>
                            <tr className="border-b border-slate-200 text-slate-500">
                              <th className="sticky-col min-w-52 border-r border-slate-200 px-3 py-1.5">
                                Process &amp; Operating Calendar
                              </th>
                              {dates.map((d) => (
                                <th
                                  key={d}
                                  className="min-w-9 border-r border-slate-100 px-1 py-1 text-center font-mono-code"
                                >
                                  {d.slice(8)}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {rules.map((rule) => {
                              const proc = state.processes.find((p) => p.id === rule.processId);
                              return (
                                <tr key={rule.id}>
                                  <th className="sticky-col border-r border-slate-200 px-3 py-2 font-normal">
                                    <div className="font-semibold text-slate-900">
                                      {proc?.name} ({proc?.code})
                                    </div>
                                    <div className="mt-0.5">
                                      <CalendarBadge calendar={rule.operatingCalendar} />
                                    </div>
                                  </th>
                                  {dates.map((d) => {
                                    const cell = validation?.coverageMatrix.find(
                                      (c) =>
                                        c.brandId === brand.id &&
                                        c.processId === rule.processId &&
                                        c.date === d,
                                    );
                                    if (!cell || !cell.isOperating) {
                                      return (
                                        <td
                                          key={d}
                                          className="border-r border-slate-100 bg-slate-50 text-center text-[10px] text-slate-400"
                                          title={`${d}: Non-operating day`}
                                        >
                                          —
                                        </td>
                                      );
                                    }
                                    const names = cell.assignedEmployeeIds
                                      .map((id) => state.employees.find((e) => e.id === id)?.fullName)
                                      .join(', ');
                                    const cls =
                                      cell.status === 'covered'
                                        ? 'bg-emerald-50 text-emerald-700'
                                        : cell.status === 'understaffed'
                                        ? 'bg-amber-50 text-amber-800 font-bold'
                                        : 'bg-rose-100 text-rose-800 font-bold';
                                    return (
                                      <td
                                        key={d}
                                        className={`border-r border-slate-100 px-1 py-1.5 text-center font-mono-code text-[10px] ${cls}`}
                                        title={`${d}: ${cell.actual}/${cell.required} covered (${names || 'NONE'})`}
                                      >
                                        {cell.actual}/{cell.required}
                                      </td>
                                    );
                                  })}
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })}
            </div>
          )}

          {/* VIEW D: PROCESS-WISE VIEW */}
          {activeTab === 'process' && (
            <div className="space-y-4">
              <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white p-4 text-xs">
                <label className="font-semibold text-slate-700">Select Process:</label>
                <div className="flex flex-wrap gap-2">
                  {state.processes.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setProcessFilter(p.id)}
                      className={`rounded-lg border px-3 py-1.5 font-medium ${
                        processFilter === p.id
                          ? 'border-indigo-600 bg-indigo-600 text-white'
                          : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {p.name} ({p.code})
                    </button>
                  ))}
                </div>
              </div>

              <div
                tabIndex={0}
                role="region"
                aria-label="Process-wise staffing matrix"
                className="table-wrapper rounded-xl border border-slate-200 bg-white"
              >
                <table className="roster-grid-table w-full text-left text-[11px]">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-600">
                      <th className="sticky-col min-w-52 border-r border-slate-200 px-3 py-2">
                        Brand (Required vs. Actual)
                      </th>
                      {dates.map((d) => (
                        <th
                          key={d}
                          className="min-w-9 border-r border-slate-100 px-1 py-1.5 text-center font-mono-code"
                        >
                          {d.slice(8)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {state.brandProcessRules
                      .filter((r) => r.processId === processFilter && r.isActive)
                      .map((rule) => {
                        const brand = state.brands.find((b) => b.id === rule.brandId);
                        return (
                          <tr key={rule.id}>
                            <th className="sticky-col border-r border-slate-200 px-3 py-2 font-normal">
                              <div className="font-semibold text-slate-900">{brand?.name}</div>
                              <div className="text-[10px] text-slate-500">
                                {rule.operatingCalendar} • Min {rule.minDailyStaffing}
                              </div>
                            </th>
                            {dates.map((d) => {
                              const cell = validation?.coverageMatrix.find(
                                (c) =>
                                  c.brandId === rule.brandId &&
                                  c.processId === processFilter &&
                                  c.date === d,
                              );
                              if (!cell || !cell.isOperating) {
                                return (
                                  <td
                                    key={d}
                                    className="border-r border-slate-100 bg-slate-50 text-center text-slate-400"
                                  >
                                    —
                                  </td>
                                );
                              }
                              const cls =
                                cell.status === 'covered'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : cell.status === 'understaffed'
                                  ? 'bg-amber-50 text-amber-800 font-bold'
                                  : 'bg-rose-100 text-rose-800 font-bold';
                              return (
                                <td
                                  key={d}
                                  className={`border-r border-slate-100 px-1 py-1.5 text-center font-mono-code ${cls}`}
                                  title={cell.assignedEmployeeIds
                                    .map((id) => state.employees.find((e) => e.id === id)?.fullName)
                                    .join(', ')}
                                >
                                  {cell.actual}/{cell.required}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* VIEW E: EMPLOYEE-WISE VIEW */}
          {activeTab === 'employee' && selectedEmployeeObj && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 text-xs">
                <div className="flex items-center gap-3">
                  <label htmlFor="emp-view-select" className="font-semibold text-slate-700">
                    Select Employee:
                  </label>
                  <select
                    id="emp-view-select"
                    value={selectedEmployeeObj.id}
                    onChange={(e) => setEmpFilter(e.target.value)}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-medium text-slate-900"
                  >
                    {state.employees
                      .filter((e) => e.employmentStatus !== 'inactive')
                      .map((e) => (
                        <option key={e.id} value={e.id}>
                          {e.fullName} ({e.employeeCode}) — {e.designation}
                        </option>
                      ))}
                  </select>
                </div>

                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-600">
                  <span>
                    Pref. Off:{' '}
                    <strong className="text-slate-900">
                      {getWeekdayLong(selectedEmployeeObj.preferredWeeklyOff)}
                    </strong>
                  </span>
                  <span>•</span>
                  <span>
                    Holiday Eligible:{' '}
                    <strong className="text-slate-900">
                      {selectedEmployeeObj.publicHolidayAvailable ? 'Yes' : 'No'}
                    </strong>
                  </span>
                </div>
              </div>

              {/* Employee Monthly Calendar Cards */}
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-slate-900">
                    {selectedEmployeeObj.fullName} — {getMonthLabel(selectedYear, selectedMonth)}{' '}
                    Individual Schedule
                  </h3>
                  <div className="flex gap-3 text-xs">
                    <span className="text-emerald-700 font-medium">
                      <CheckCircle2 className="mr-1 inline h-3.5 w-3.5" />
                      {
                        activeAssignments.filter(
                          (a) =>
                            a.employeeId === selectedEmployeeObj.id && a.status === 'working',
                        ).length
                      }{' '}
                      Working Days
                    </span>
                    <span className="text-slate-600 font-medium">
                      {
                        activeAssignments.filter(
                          (a) =>
                            a.employeeId === selectedEmployeeObj.id && a.status === 'weekly_off',
                        ).length
                      }{' '}
                      Weekly Offs
                    </span>
                    <span className="text-amber-700 font-medium">
                      {
                        activeAssignments.filter(
                          (a) =>
                            a.employeeId === selectedEmployeeObj.id &&
                            (a.status === 'leave' || a.status === 'comp_off'),
                        ).length
                      }{' '}
                      Leaves
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 md:grid-cols-7">
                  {dates.map((d) => {
                    const a = assignmentLookup.get(`${selectedEmployeeObj.id}:${d}`);
                    const dow = getDayOfWeek(d);
                    const hasConf = conflictDatesByEmp.has(`${selectedEmployeeObj.id}:${d}`);
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() => openCellEditor(selectedEmployeeObj.id, d)}
                        className={`flex flex-col justify-between rounded-lg border p-2.5 text-left transition-colors ${
                          hasConf
                            ? 'border-rose-400 bg-rose-50'
                            : a?.status === 'working'
                            ? 'border-emerald-200 bg-emerald-50/50 hover:bg-emerald-50'
                            : a?.status === 'weekly_off'
                            ? 'border-slate-200 bg-slate-50 hover:bg-slate-100'
                            : a?.status === 'leave' || a?.status === 'comp_off'
                            ? 'border-amber-200 bg-amber-50/70'
                            : 'border-violet-200 bg-violet-50/70'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono-code text-xs font-semibold text-slate-800">
                            {d.slice(8)} {getWeekdayShort(dow)}
                          </span>
                          {a && <DayStatusBadge status={a.status} compact />}
                        </div>
                        <div className="mt-2 space-y-1 text-[10px]">
                          {a?.status === 'working' ? (
                            a.allocations.length > 0 ? (
                              a.allocations.map((al, i) => {
                                const b = state.brands.find((x) => x.id === al.brandId);
                                const p = state.processes.find((x) => x.id === al.processId);
                                return (
                                  <div
                                    key={i}
                                    className="truncate rounded bg-white px-1.5 py-0.5 font-medium text-slate-700 border border-slate-200"
                                  >
                                    {b?.name} ({p?.code})
                                  </div>
                                );
                              })
                            ) : (
                              <span className="text-slate-500">Pod Standby</span>
                            )
                          ) : (
                            <span className="text-slate-500 capitalize">
                              {a?.status.replace('_', ' ') ?? 'Unassigned'}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {/* Manual Assignment Editor Modal */}
      <ModalDialog
        open={Boolean(editTarget)}
        onClose={() => setEditTarget(null)}
        title={
          editTarget
            ? `Edit Schedule — ${
                state.employees.find((e) => e.id === editTarget.employeeId)?.fullName
              } (${editTarget.date})`
            : 'Edit Schedule'
        }
        subtitle="Changes are validated immediately against leave, calendar, and minimum staffing constraints."
      >
        {editTarget && (
          <form onSubmit={handleSaveCell} className="space-y-4 text-xs">
            <div>
              <label className="mb-1 block font-medium text-slate-700">Day Status</label>
              <select
                value={editStatus}
                onChange={(e) => setEditStatus(e.target.value as DayAssignmentStatus)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              >
                <option value="working">Working</option>
                <option value="weekly_off">Weekly Off</option>
                <option value="leave">Leave</option>
                <option value="comp_off">Comp-Off</option>
                <option value="public_holiday">Public Holiday</option>
              </select>
            </div>

            {editStatus === 'working' && (
              <div>
                <span className="mb-1 block font-medium text-slate-700">
                  Brand &amp; Process Allocations for {editTarget.date}
                </span>
                <div className="max-h-56 space-y-2 overflow-y-auto rounded-lg border border-slate-200 p-2.5">
                  {state.brands
                    .filter((b) => b.isActive)
                    .map((b) => {
                      const rules = state.brandProcessRules.filter(
                        (r) => r.brandId === b.id && r.isActive,
                      );
                      return (
                        <div key={b.id} className="border-b border-slate-100 pb-2 last:border-b-0">
                          <div className="font-semibold text-slate-800">{b.name}</div>
                          <div className="mt-1 flex flex-wrap gap-2">
                            {rules.map((r) => {
                              const p = state.processes.find((x) => x.id === r.processId);
                              const checked = editAllocations.some(
                                (al) => al.brandId === b.id && al.processId === r.processId,
                              );
                              return (
                                <label
                                  key={r.id}
                                  className={`inline-flex cursor-pointer items-center gap-1 rounded border px-2 py-0.5 ${
                                    checked
                                      ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                                      : 'border-slate-200 bg-white text-slate-600'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleEditAllocation(b.id, r.processId)}
                                  />
                                  {p?.code}
                                </label>
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}

            <div>
              <label className="mb-1 block font-medium text-slate-700">Override Reason</label>
              <input
                type="text"
                placeholder="e.g., Covering Rahul's approved leave"
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
            </div>

            {cellError && apiError && (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700">
                {apiError}
              </div>
            )}

            <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                disabled={savingCell}
                onClick={() => setEditTarget(null)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 font-medium text-slate-700 disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingCell}
                className="rounded-lg bg-indigo-600 px-4 py-1.5 font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
              >
                {savingCell ? 'Saving...' : 'Save & Revalidate'}
              </button>
            </div>
          </form>
        )}
      </ModalDialog>
    </div>
  );
};
