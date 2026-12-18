import React, { useMemo } from 'react';
import { Download } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useRoster } from '../context/RosterContext';
import { getMonthLabel, getWeekdayLong, validateRosterPeriod } from '../engine';
import { downloadCsv } from '../utils/csvExport';

export const ReportsPage: React.FC = () => {
  const { state, selectedMonth, selectedYear, activeRosterPeriod, activeAssignments, activeConflicts } =
    useRoster();

  const validation = useMemo(() => {
    if (!activeRosterPeriod) return null;
    return validateRosterPeriod({
      rosterPeriod: activeRosterPeriod,
      assignments: activeAssignments,
      state,
    });
  }, [activeRosterPeriod, activeAssignments, state]);

  // 1. Monthly Employee Working-Day & Weekly-Off Report
  const employeeReport = useMemo(() => {
    return state.employees
      .filter((e) => e.employmentStatus !== 'inactive')
      .map((emp) => {
        const rows = activeAssignments.filter((a) => a.employeeId === emp.id);
        const working = rows.filter((r) => r.status === 'working').length;
        const weeklyOff = rows.filter((r) => r.status === 'weekly_off').length;
        const leaves = rows.filter((r) => r.status === 'leave' || r.status === 'comp_off').length;
        const holidays = rows.filter((r) => r.status === 'public_holiday').length;
        const pod = state.pods.find((p) => p.id === emp.podId);
        return {
          emp,
          podName: pod?.name ?? 'Unassigned',
          working,
          weeklyOff,
          leaves,
          holidays,
        };
      });
  }, [state.employees, state.pods, activeAssignments]);

  // 2. Brand Coverage Report
  const brandReport = useMemo(() => {
    return state.brands
      .filter((b) => b.isActive)
      .map((brand) => {
        const cells =
          validation?.coverageMatrix.filter((c) => c.brandId === brand.id && c.isOperating) ?? [];
        const covered = cells.filter((c) => c.status === 'covered').length;
        const uncovered = cells.filter((c) => c.status === 'uncovered').length;
        const understaffed = cells.filter((c) => c.status === 'understaffed').length;
        const pct = cells.length > 0 ? Math.round((covered / cells.length) * 1000) / 10 : 100;
        return { brand, total: cells.length, covered, understaffed, uncovered, pct };
      });
  }, [state.brands, validation]);

  // 3. Process Staffing Report
  const processReport = useMemo(() => {
    return state.processes.map((proc) => {
      const cells =
        validation?.coverageMatrix.filter((c) => c.processId === proc.id && c.isOperating) ?? [];
      const requiredSeats = cells.reduce((sum, c) => sum + c.required, 0);
      const actualSeats = cells.reduce((sum, c) => sum + c.actual, 0);
      const pct =
        requiredSeats > 0 ? Math.min(100, Math.round((actualSeats / requiredSeats) * 1000) / 10) : 100;
      return { proc, operatingSlots: cells.length, requiredSeats, actualSeats, pct };
    });
  }, [state.processes, validation]);

  // 4. Pod-wise Staffing Report
  const podReport = useMemo(() => {
    return state.pods.map((pod) => {
      const members = state.employees.filter(
        (e) => e.podId === pod.id && e.employmentStatus !== 'inactive',
      );
      const memberIds = new Set(members.map((m) => m.id));
      const rows = activeAssignments.filter((a) => memberIds.has(a.employeeId));
      const workDays = rows.filter((r) => r.status === 'working').length;
      const offDays = rows.filter((r) => r.status === 'weekly_off').length;
      const leaveDays = rows.filter((r) => r.status === 'leave' || r.status === 'comp_off').length;
      return { pod, headcount: members.length, workDays, offDays, leaveDays };
    });
  }, [state.pods, state.employees, activeAssignments]);

  // 5. Weekly-Off Distribution by Weekday
  const weeklyOffDistribution = useMemo(() => {
    const counts = [0, 0, 0, 0, 0, 0, 0];
    for (const a of activeAssignments) {
      if (a.status === 'weekly_off') {
        const [y, m, d] = a.date.split('-').map(Number);
        const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
        counts[dow]++;
      }
    }
    return counts.map((count, dow) => ({
      day: getWeekdayLong(dow).slice(0, 3),
      offs: count,
    }));
  }, [activeAssignments]);

  const exportEmployeeCsv = () => {
    downloadCsv(
      `employee-working-days-${selectedYear}-${selectedMonth}.csv`,
      ['Employee ID', 'Name', 'Pod', 'Preferred Off', 'Working Days', 'Weekly Offs', 'Leaves', 'Holidays'],
      employeeReport.map((r) => [
        r.emp.employeeCode,
        r.emp.fullName,
        r.podName,
        getWeekdayLong(r.emp.preferredWeeklyOff),
        r.working,
        r.weeklyOff,
        r.leaves,
        r.holidays,
      ]),
    );
  };

  const exportBrandCsv = () => {
    downloadCsv(
      `brand-coverage-${selectedYear}-${selectedMonth}.csv`,
      ['Brand Code', 'Brand Name', 'Operating Slots', 'Covered', 'Understaffed', 'Uncovered', 'Coverage %'],
      brandReport.map((r) => [
        r.brand.brandCode,
        r.brand.name,
        r.total,
        r.covered,
        r.understaffed,
        r.uncovered,
        `${r.pct}%`,
      ]),
    );
  };

  const exportConflictsCsv = () => {
    downloadCsv(
      `scheduling-conflicts-${selectedYear}-${selectedMonth}.csv`,
      ['Conflict ID', 'Severity', 'Status', 'Date', 'Type', 'Title', 'Description', 'Suggested Resolution'],
      activeConflicts.map((c) => [
        c.id,
        c.severity,
        c.status,
        c.date,
        c.type,
        c.title,
        c.description,
        c.suggestedResolution,
      ]),
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 text-xs">
        <div>
          <span className="font-semibold text-slate-900">
            Analytics for {getMonthLabel(selectedYear, selectedMonth)}
          </span>
          <span className="ml-2 text-slate-500">
            Derived directly from active roster assignments and validation runs.
          </span>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={exportEmployeeCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
          >
            <Download className="h-3.5 w-3.5" /> Employee Report CSV
          </button>
          <button
            type="button"
            onClick={exportBrandCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
          >
            <Download className="h-3.5 w-3.5" /> Brand Coverage CSV
          </button>
          <button
            type="button"
            onClick={exportConflictsCsv}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-100"
          >
            <Download className="h-3.5 w-3.5" /> Conflicts CSV
          </button>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-slate-900">Weekly-Off Distribution by Weekday</h2>
          <p className="mb-3 text-xs text-slate-500">
            Employee weekly offs staggered across days of the week to protect 7-day brands
          </p>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={weeklyOffDistribution}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#64748b' }} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} />
                <Tooltip />
                <Bar dataKey="offs" name="Weekly Offs" fill="#4f46e5" radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-slate-900">Brand Coverage Percentage</h2>
          <p className="mb-3 text-xs text-slate-500">
            Percentage of operating brand-process shifts meeting minimum staffing requirements
          </p>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={brandReport.map((b) => ({
                  name: b.brand.brandCode.replace('BRD-', ''),
                  coverage: b.pct,
                }))}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#64748b' }} />
                <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748b' }} />
                <Tooltip />
                <Bar dataKey="coverage" name="Coverage %" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                  {brandReport.map((b, idx) => (
                    <Cell
                      key={idx}
                      fill={b.pct === 100 ? '#10b981' : b.pct >= 90 ? '#f59e0b' : '#ef4444'}
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Process & Pod Reports */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">Process Staffing Report</h2>
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
              <tr>
                <th className="py-2">Process</th>
                <th className="py-2">Operating Slots</th>
                <th className="py-2">Actual / Req Seats</th>
                <th className="py-2 text-right">Fulfillment</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {processReport.map((r) => (
                <tr key={r.proc.id}>
                  <td className="py-2.5 font-medium text-slate-900">
                    {r.proc.name} ({r.proc.code})
                  </td>
                  <td className="py-2.5 text-slate-600">{r.operatingSlots}</td>
                  <td className="py-2.5 font-mono-code text-slate-700">
                    {r.actualSeats} / {r.requiredSeats}
                  </td>
                  <td className="py-2.5 text-right font-semibold text-slate-900">{r.pct}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="mb-3 text-sm font-semibold text-slate-900">Pod-Wise Staffing &amp; Leave Utilization</h2>
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 text-[11px] uppercase text-slate-500">
              <tr>
                <th className="py-2">Pod</th>
                <th className="py-2">Headcount</th>
                <th className="py-2">Work Days</th>
                <th className="py-2">Weekly Offs</th>
                <th className="py-2 text-right">Leave Days</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {podReport.map((r) => (
                <tr key={r.pod.id}>
                  <td className="py-2.5 font-medium text-slate-900">{r.pod.name}</td>
                  <td className="py-2.5 text-slate-600">{r.headcount}</td>
                  <td className="py-2.5 font-mono-code text-emerald-700">{r.workDays}</td>
                  <td className="py-2.5 font-mono-code text-slate-600">{r.offDays}</td>
                  <td className="py-2.5 text-right font-mono-code text-amber-700">{r.leaveDays}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Employee Monthly Working-Day Table */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <h2 className="mb-3 text-sm font-semibold text-slate-900">
          Monthly Employee Working-Day &amp; Leave Utilization Report
        </h2>
        <div
          tabIndex={0}
          role="region"
          aria-label="Employee working day report"
          className="table-wrapper max-h-80"
        >
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2">Code</th>
                <th className="px-3 py-2">Employee</th>
                <th className="px-3 py-2">Pod</th>
                <th className="px-3 py-2">Working</th>
                <th className="px-3 py-2">Weekly Offs</th>
                <th className="px-3 py-2">Leaves</th>
                <th className="px-3 py-2">Holidays</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {employeeReport.map((r) => (
                <tr key={r.emp.id}>
                  <td className="px-3 py-2 font-mono-code text-slate-600">{r.emp.employeeCode}</td>
                  <td className="px-3 py-2 font-medium text-slate-900">{r.emp.fullName}</td>
                  <td className="px-3 py-2 text-slate-600">{r.podName}</td>
                  <td className="px-3 py-2 font-mono-code font-semibold text-emerald-700">
                    {r.working}
                  </td>
                  <td className="px-3 py-2 font-mono-code text-slate-600">{r.weeklyOff}</td>
                  <td className="px-3 py-2 font-mono-code text-amber-700">{r.leaves}</td>
                  <td className="px-3 py-2 font-mono-code text-violet-700">{r.holidays}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
