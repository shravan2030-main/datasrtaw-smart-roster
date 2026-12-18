import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Briefcase,
  Building2,
  CalendarCheck2,
  CalendarOff,
  CheckCircle2,
  Cpu,
  UserCheck,
  Users,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useRoster } from '../context/RosterContext';
import { getMonthDates, getMonthLabel, validateRosterPeriod } from '../engine';
import { SeverityBadge, RosterStatusBadge } from '../components/ui/StatusBadge';

export const DashboardPage: React.FC = () => {
  const {
    state,
    selectedMonth,
    selectedYear,
    activeRosterPeriod,
    activeAssignments,
    activeConflicts,
  } = useRoster();

  const dates = useMemo(
    () => getMonthDates(selectedYear, selectedMonth),
    [selectedYear, selectedMonth],
  );

  // Reference date for "currently working / weekly off / on leave" snapshot
  const defaultRefDate = useMemo(() => {
    const todayIso = '2026-12-13';
    if (dates.includes(todayIso)) return todayIso;
    return dates[0] ?? todayIso;
  }, [dates]);

  const [refDate, setRefDate] = useState<string>(defaultRefDate);
  const effectiveRefDate = dates.includes(refDate) ? refDate : defaultRefDate;

  const validation = useMemo(() => {
    if (!activeRosterPeriod) return null;
    return validateRosterPeriod({
      rosterPeriod: activeRosterPeriod,
      assignments: activeAssignments,
      state,
    });
  }, [activeRosterPeriod, activeAssignments, state]);

  const activeEmployees = useMemo(
    () => state.employees.filter((e) => e.employmentStatus !== 'inactive'),
    [state.employees],
  );
  const activeBrands = useMemo(() => state.brands.filter((b) => b.isActive), [state.brands]);
  const activePods = useMemo(() => state.pods.filter((p) => p.isActive), [state.pods]);
  const activeProcesses = useMemo(() => state.processes.filter((p) => p.isActive), [state.processes]);

  // Snapshot counts on effectiveRefDate
  const daySnapshot = useMemo(() => {
    const dayRows = activeAssignments.filter((a) => a.date === effectiveRefDate);
    return {
      working: dayRows.filter((a) => a.status === 'working').length,
      weeklyOff: dayRows.filter((a) => a.status === 'weekly_off').length,
      onLeave: dayRows.filter((a) => a.status === 'leave' || a.status === 'comp_off').length,
      holiday: dayRows.filter((a) => a.status === 'public_holiday').length,
    };
  }, [activeAssignments, effectiveRefDate]);

  // Overall coverage percentage
  const coverageStats = useMemo(() => {
    if (!validation) return { percent: 0, covered: 0, total: 0 };
    const op = validation.coverageMatrix.filter((c) => c.isOperating);
    const cov = op.filter((c) => c.status === 'covered');
    return {
      percent: op.length > 0 ? Math.round((cov.length / op.length) * 1000) / 10 : 100,
      covered: cov.length,
      total: op.length,
    };
  }, [validation]);

  const openConflicts = useMemo(
    () => activeConflicts.filter((c) => c.status === 'open'),
    [activeConflicts],
  );
  const criticalOpen = openConflicts.filter(
    (c) => c.severity === 'critical' || c.severity === 'high',
  );
  const mediumOpen = openConflicts.filter((c) => c.severity === 'medium');

  // Daily roster overview chart data
  const dailyChartData = useMemo(() => {
    return dates.map((d) => {
      const rows = activeAssignments.filter((a) => a.date === d);
      return {
        day: d.slice(8),
        Working: rows.filter((r) => r.status === 'working').length,
        Off: rows.filter((r) => r.status === 'weekly_off').length,
        LeaveHoliday: rows.filter(
          (r) => r.status === 'leave' || r.status === 'comp_off' || r.status === 'public_holiday',
        ).length,
      };
    });
  }, [dates, activeAssignments]);

  // Brand-wise coverage breakdown
  const brandCoverageList = useMemo(() => {
    if (!validation) return [];
    return activeBrands.map((brand) => {
      const cells = validation.coverageMatrix.filter(
        (c) => c.brandId === brand.id && c.isOperating,
      );
      const covered = cells.filter((c) => c.status === 'covered').length;
      const pct = cells.length > 0 ? Math.round((covered / cells.length) * 100) : 100;
      const assignedEmps = state.employeeBrandAssignments.filter(
        (ba) => ba.brandId === brand.id,
      ).length;
      return {
        brand,
        pct,
        covered,
        total: cells.length,
        assignedEmps,
      };
    });
  }, [validation, activeBrands, state.employeeBrandAssignments]);

  // Pod-wise employee distribution
  const podDistribution = useMemo(() => {
    return activePods.map((pod) => {
      const members = activeEmployees.filter((e) => e.podId === pod.id);
      const podBrands = activeBrands.filter((b) => b.podId === pod.id);
      const lead = state.employees.find((e) => e.id === pod.leadEmployeeId);
      return {
        pod,
        memberCount: members.length,
        brandCount: podBrands.length,
        leadName: lead?.fullName ?? 'Unassigned',
      };
    });
  }, [activePods, activeEmployees, activeBrands, state.employees]);

  // Process-wise staffing summary
  const processStaffing = useMemo(() => {
    return activeProcesses.map((proc) => {
      const qualifiedCount = new Set(
        state.employeeProcessAssignments
          .filter((pa) => pa.processId === proc.id)
          .map((pa) => pa.employeeId),
      ).size;
      const brandRules = state.brandProcessRules.filter(
        (r) => r.processId === proc.id && r.isActive,
      );
      const covCells =
        validation?.coverageMatrix.filter((c) => c.processId === proc.id && c.isOperating) ?? [];
      const covPct =
        covCells.length > 0
          ? Math.round(
              (covCells.filter((c) => c.status === 'covered').length / covCells.length) * 100,
            )
          : 100;
      return {
        proc,
        qualifiedCount,
        activeBrandsCount: brandRules.length,
        covPct,
      };
    });
  }, [activeProcesses, state.employeeProcessAssignments, state.brandProcessRules, validation]);

  const upcomingLeaves = useMemo(() => {
    return [...state.leaves]
      .filter((l) => l.status === 'approved' || l.status === 'pending')
      .sort((a, b) => a.startDate.localeCompare(b.startDate))
      .slice(0, 6);
  }, [state.leaves]);

  return (
    <div className="space-y-6">
      {/* Period Status Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-50 text-indigo-600">
            <CalendarCheck2 className="h-5 w-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-slate-900">
                {getMonthLabel(selectedYear, selectedMonth)} Roster
              </span>
              {activeRosterPeriod ? (
                <RosterStatusBadge
                  status={activeRosterPeriod.status}
                  criticalHighCount={criticalOpen.length}
                  mediumCount={mediumOpen.length}
                />
              ) : (
                <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 border border-amber-200">
                  Not Generated Yet
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500">
              {activeRosterPeriod
                ? `Generated ${new Date(activeRosterPeriod.generatedAt).toLocaleString()} • ${coverageStats.covered}/${coverageStats.total} brand-process shifts covered${
                    criticalOpen.length > 0
                      ? ` • ${criticalOpen.length} unresolved critical/high conflict(s)`
                      : ' • Zero blocking conflicts'
                  }`
                : 'Click Generate Roster in the top bar to build the schedule for this month.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor="dash-ref-date" className="text-xs font-medium text-slate-600">
            Snapshot Date:
          </label>
          <select
            id="dash-ref-date"
            value={effectiveRefDate}
            onChange={(e) => setRefDate(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700"
          >
            {dates.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Top KPI Grid */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Total Employees</span>
            <Users className="h-4 w-4 text-slate-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold text-slate-900">{activeEmployees.length}</div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {state.employees.length} total ({state.employees.length - activeEmployees.length} inactive)
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>D2C Brands</span>
            <Building2 className="h-4 w-4 text-slate-400" />
          </div>
          <div className="mt-2 text-2xl font-semibold text-slate-900">{activeBrands.length}</div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {activePods.length} pods • {activeProcesses.length} processes
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Working ({effectiveRefDate.slice(5)})</span>
            <UserCheck className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 text-2xl font-semibold text-emerald-700">{daySnapshot.working}</div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {daySnapshot.weeklyOff} weekly off • {daySnapshot.onLeave} leave
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Overall Coverage</span>
            <CheckCircle2 className="h-4 w-4 text-indigo-600" />
          </div>
          <div className="mt-2 text-2xl font-semibold text-indigo-700">
            {coverageStats.percent}%
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {coverageStats.covered} / {coverageStats.total} operating slots
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 col-span-2 sm:col-span-1">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500">
            <span>Open Conflicts</span>
            <AlertTriangle
              className={`h-4 w-4 ${criticalOpen.length > 0 ? 'text-rose-600' : 'text-slate-400'}`}
            />
          </div>
          <div
            className={`mt-2 text-2xl font-semibold ${
              criticalOpen.length > 0 ? 'text-rose-700' : 'text-slate-900'
            }`}
          >
            {openConflicts.length}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {criticalOpen.length} critical / high priority
          </div>
        </div>
      </div>

      {/* Main Chart + Pod Distribution */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Monthly Daily Workforce Distribution
              </h2>
              <p className="text-xs text-slate-500">
                Daily active working headcount vs. weekly offs and leaves across{' '}
                {getMonthLabel(selectedYear, selectedMonth)}
              </p>
            </div>
            <Link
              to="/roster"
              className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-700"
            >
              Open Roster Grid <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dailyChartData} margin={{ top: 8, right: 8, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                <Tooltip
                  contentStyle={{
                    fontSize: '12px',
                    borderRadius: '8px',
                    border: '1px solid #e2e8f0',
                  }}
                />
                <Bar dataKey="Working" stackId="a" fill="#10b981" radius={[0, 0, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="Off" stackId="a" fill="#94a3b8" radius={[0, 0, 0, 0]} isAnimationActive={false} />
                <Bar
                  dataKey="LeaveHoliday"
                  name="Leave / Holiday"
                  stackId="a"
                  fill="#f59e0b"
                  radius={[3, 3, 0, 0]}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Pod-wise Employee Distribution */}
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Pod Distribution</h2>
            <Link
              to="/pods"
              className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
            >
              Manage Pods
            </Link>
          </div>
          <div className="space-y-3">
            {podDistribution.map(({ pod, memberCount, brandCount, leadName }) => (
              <div
                key={pod.id}
                className="rounded-lg border border-slate-100 bg-slate-50/70 p-3"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: pod.color }}
                    />
                    <span className="text-xs font-semibold text-slate-900">{pod.name}</span>
                  </div>
                  <span className="rounded bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 border border-slate-200">
                    {memberCount} staff
                  </span>
                </div>
                <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500">
                  <span>Lead: {leadName}</span>
                  <span>{brandCount} brands</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Brand Coverage + Process Staffing */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">Brand-wise Coverage</h2>
              <p className="text-xs text-slate-500">
                Monthly fulfillment rate across single &amp; multi-resource client accounts
              </p>
            </div>
            <Link to="/brands" className="text-xs font-medium text-indigo-600 hover:text-indigo-700">
              View All
            </Link>
          </div>
          <div className="max-h-72 space-y-2.5 overflow-y-auto pr-1">
            {brandCoverageList.map(({ brand, pct, covered, total, assignedEmps }) => (
              <div key={brand.id} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-slate-800">{brand.name}</span>
                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-600">
                      {assignedEmps === 1 ? 'Single-owner' : `${assignedEmps} staff`}
                    </span>
                  </div>
                  <span
                    className={`font-semibold ${
                      pct === 100
                        ? 'text-emerald-700'
                        : pct >= 90
                        ? 'text-amber-700'
                        : 'text-rose-700'
                    }`}
                  >
                    {pct}% ({covered}/{total})
                  </span>
                </div>
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100">
                  <div
                    className={`h-full rounded-full ${
                      pct === 100
                        ? 'bg-emerald-500'
                        : pct >= 90
                        ? 'bg-amber-500'
                        : 'bg-rose-500'
                    }`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Process Staffing + Critical Alerts */}
        <div className="space-y-6">
          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Cpu className="h-4 w-4 text-slate-500" />
                <h2 className="text-sm font-semibold text-slate-900">Process-wise Staffing</h2>
              </div>
              <Link
                to="/processes"
                className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
              >
                Configure
              </Link>
            </div>
            <div className="grid grid-cols-2 gap-3">
              {processStaffing.map(({ proc, qualifiedCount, activeBrandsCount, covPct }) => (
                <div key={proc.id} className="rounded-lg border border-slate-200 p-3">
                  <div className="flex items-center justify-between">
                    <span className="font-mono-code text-xs font-semibold text-indigo-700">
                      {proc.code}
                    </span>
                    <span className="text-xs font-semibold text-slate-800">{covPct}% cov</span>
                  </div>
                  <div className="mt-1 text-xs font-medium text-slate-900 truncate">{proc.name}</div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    {qualifiedCount} trained • {activeBrandsCount} brand rules
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 bg-white p-5">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-rose-600" />
                <h2 className="text-sm font-semibold text-slate-900">Critical Coverage Alerts</h2>
              </div>
              <Link
                to="/conflicts"
                className="text-xs font-medium text-indigo-600 hover:text-indigo-700"
              >
                Resolve All ({openConflicts.length})
              </Link>
            </div>
            {criticalOpen.length === 0 ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-800">
                Zero critical or high coverage alerts for this period.
              </div>
            ) : (
              <div className="space-y-2">
                {criticalOpen.slice(0, 4).map((c) => (
                  <div
                    key={c.id}
                    className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-2.5"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <SeverityBadge severity={c.severity} />
                        <span className="font-mono-code text-[11px] text-slate-500">{c.date}</span>
                      </div>
                      <div className="mt-1 truncate text-xs font-medium text-slate-900">
                        {c.title}
                      </div>
                    </div>
                    <Link
                      to="/conflicts"
                      className="shrink-0 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                    >
                      Fix
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Upcoming Leaves + Recent Changes */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <CalendarOff className="h-4 w-4 text-amber-600" />
              <h2 className="text-sm font-semibold text-slate-900">Upcoming &amp; Pending Leaves</h2>
            </div>
            <Link to="/leaves" className="text-xs font-medium text-indigo-600 hover:text-indigo-700">
              Manage Leaves
            </Link>
          </div>
          <div className="divide-y divide-slate-100">
            {upcomingLeaves.map((lv) => {
              const emp = state.employees.find((e) => e.id === lv.employeeId);
              return (
                <div key={lv.id} className="flex items-center justify-between py-2.5 text-xs">
                  <div>
                    <div className="font-medium text-slate-900">
                      {emp?.fullName ?? lv.employeeId}{' '}
                      <span className="text-slate-400">({emp?.employeeCode})</span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {lv.startDate} to {lv.endDate} • {lv.reason}
                    </div>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-medium capitalize ${
                      lv.status === 'approved'
                        ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                        : 'bg-amber-50 text-amber-700 border border-amber-200'
                    }`}
                  >
                    {lv.status}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Briefcase className="h-4 w-4 text-slate-500" />
              <h2 className="text-sm font-semibold text-slate-900">Recent Roster Changes</h2>
            </div>
          </div>
          <div className="divide-y divide-slate-100">
            {state.changeLogs.slice(0, 6).map((log) => (
              <div key={log.id} className="py-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-slate-900">{log.action}</span>
                  <span className="text-[11px] text-slate-400">
                    {new Date(log.timestamp).toLocaleDateString()}
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-slate-500">{log.details}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
