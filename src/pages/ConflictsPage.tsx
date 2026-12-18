import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { AlertTriangle, CheckCircle2, Filter, ShieldAlert, Sliders, UserPlus } from 'lucide-react';
import { useRoster } from '../context/RosterContext';
import type { ConflictSeverity, ConflictStatus } from '../types/roster';
import { SeverityBadge } from '../components/ui/StatusBadge';

export const ConflictsPage: React.FC = () => {
  const { state, activeConflicts, resolveConflict, acknowledgeConflict } = useRoster();

  const [severityFilter, setSeverityFilter] = useState<'all' | ConflictSeverity>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ConflictStatus>('open');
  const [brandFilter, setBrandFilter] = useState<string>('all');
  const [sortBy, setSortBy] = useState<'severity' | 'date'>('severity');
  const [selectedReplacement, setSelectedReplacement] = useState<Record<string, string>>({});
  const [busyConflictId, setBusyConflictId] = useState<string | null>(null);

  const counts = useMemo(() => {
    const open = activeConflicts.filter((c) => c.status === 'open');
    return {
      critical: open.filter((c) => c.severity === 'critical').length,
      high: open.filter((c) => c.severity === 'high').length,
      medium: open.filter((c) => c.severity === 'medium').length,
      low: open.filter((c) => c.severity === 'low').length,
    };
  }, [activeConflicts]);

  const filteredConflicts = useMemo(() => {
    const severityOrder: Record<ConflictSeverity, number> = {
      critical: 0,
      high: 1,
      medium: 2,
      low: 3,
    };
    return [...activeConflicts]
      .filter((c) => {
        if (severityFilter !== 'all' && c.severity !== severityFilter) return false;
        if (statusFilter !== 'all' && c.status !== statusFilter) return false;
        if (brandFilter !== 'all' && c.brandId !== brandFilter) return false;
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'date') return a.date.localeCompare(b.date);
        return severityOrder[a.severity] - severityOrder[b.severity] || a.date.localeCompare(b.date);
      });
  }, [activeConflicts, severityFilter, statusFilter, brandFilter, sortBy]);

  const activeEmployees = useMemo(
    () => state.employees.filter((e) => e.employmentStatus !== 'inactive'),
    [state.employees],
  );

  return (
    <div className="space-y-4">
      {/* Severity Breakdown Cards */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-rose-200 bg-rose-50/60 p-4">
          <div className="text-xs font-medium text-rose-800">Critical Open</div>
          <div className="mt-1 text-2xl font-semibold text-rose-900">{counts.critical}</div>
          <div className="text-[11px] text-rose-700">Zero coverage / leave collision</div>
        </div>
        <div className="rounded-xl border border-orange-200 bg-orange-50/60 p-4">
          <div className="text-xs font-medium text-orange-800">High Open</div>
          <div className="mt-1 text-2xl font-semibold text-orange-900">{counts.high}</div>
          <div className="text-[11px] text-orange-700">Understaffed / rule conflict</div>
        </div>
        <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-4">
          <div className="text-xs font-medium text-amber-800">Medium Open</div>
          <div className="mt-1 text-2xl font-semibold text-amber-900">{counts.medium}</div>
          <div className="text-[11px] text-amber-700">Consecutive workdays / load</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-600">Low / Preference Notices</div>
          <div className="mt-1 text-2xl font-semibold text-slate-900">
            {activeConflicts.filter((c) => c.severity === 'low').length}
          </div>
          <div className="text-[11px] text-slate-500">Mandatory coverage overrode pref</div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 text-xs">
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="inline-flex items-center gap-1 font-medium text-slate-600">
            <Filter className="h-3.5 w-3.5" /> Filters:
          </span>
          <select
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value as 'all' | ConflictSeverity)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5"
          >
            <option value="all">All Severities</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | ConflictStatus)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5"
          >
            <option value="open">Open Only</option>
            <option value="acknowledged">Acknowledged</option>
            <option value="all">All Statuses</option>
          </select>

          <select
            value={brandFilter}
            onChange={(e) => setBrandFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5"
          >
            <option value="all">All Brands</option>
            {state.brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <span className="text-slate-500">Sort by:</span>
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as 'severity' | 'date')}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5"
          >
            <option value="severity">Severity (Critical First)</option>
            <option value="date">Date (Chronological)</option>
          </select>
        </div>
      </div>

      {/* Conflict List */}
      {filteredConflicts.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50/60 p-10 text-center">
          <CheckCircle2 className="h-8 w-8 text-emerald-600" />
          <div className="mt-2 text-sm font-semibold text-emerald-900">
            No matching conflicts found
          </div>
          <p className="mt-1 text-xs text-emerald-700">
            All coverage requirements and mandatory constraints for the current filter are satisfied.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filteredConflicts.map((c) => {
            const brand = state.brands.find((b) => b.id === c.brandId);
            const proc = state.processes.find((p) => p.id === c.processId);
            const emp = state.employees.find((e) => e.id === c.employeeId);
            const defaultRec =
              selectedReplacement[c.id] ?? c.recommendedEmployeeIds[0] ?? activeEmployees[0]?.id ?? '';

            return (
              <div
                key={c.id}
                className="rounded-xl border border-slate-200 bg-white p-4 transition-colors"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <SeverityBadge severity={c.severity} />
                      <span className="font-mono-code rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">
                        {c.date}
                      </span>
                      {brand && (
                        <span className="rounded bg-indigo-50 px-2 py-0.5 text-[11px] font-medium text-indigo-700">
                          {brand.name}
                        </span>
                      )}
                      {proc && (
                        <span className="font-mono-code rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">
                          {proc.code}
                        </span>
                      )}
                      {emp && (
                        <span className="text-[11px] text-slate-500">
                          Affected: <strong className="text-slate-700">{emp.fullName}</strong>
                        </span>
                      )}
                    </div>
                    <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                      {c.severity === 'critical' ? (
                        <ShieldAlert className="h-4 w-4 text-rose-600" />
                      ) : (
                        <AlertTriangle className="h-4 w-4 text-amber-600" />
                      )}
                      {c.title}
                    </h3>
                    <div className="mt-2 grid grid-cols-1 gap-2 rounded-lg border border-slate-100 bg-slate-50 p-2.5 text-[11px] sm:grid-cols-3">
                      <div>
                        <span className="font-medium text-slate-500">Staffing (Avail / Req): </span>
                        <span className="font-mono-code font-semibold text-slate-900">
                          {typeof c.availableStaffing === 'number' &&
                          typeof c.requiredStaffing === 'number'
                            ? `${c.availableStaffing} / ${c.requiredStaffing}`
                            : 'Rule Violation'}
                        </span>
                      </div>
                      <div className="sm:col-span-2">
                        <span className="font-medium text-slate-500">Gap Reason: </span>
                        <span className="text-slate-800">{c.gapReason || c.description}</span>
                      </div>
                    </div>
                    <p className="text-xs text-slate-600">{c.description}</p>
                    <p className="text-xs font-medium text-indigo-700">
                      Suggested Resolution: {c.suggestedResolution}
                    </p>
                  </div>

                  {/* Resolution Controls */}
                  {c.status === 'open' && (
                    <div className="flex flex-wrap items-center gap-2">
                      {c.brandId && (
                        <>
                          <select
                            value={defaultRec}
                            onChange={(e) =>
                              setSelectedReplacement((prev) => ({
                                ...prev,
                                [c.id]: e.target.value,
                              }))
                            }
                            aria-label={`Select replacement employee for ${c.title}`}
                            className="rounded-lg border border-slate-300 bg-slate-50 px-2.5 py-1.5 text-xs"
                          >
                            {c.recommendedEmployeeIds.length > 0 && (
                              <optgroup label="Eligible Recommended Backups">
                                {c.recommendedEmployeeIds.map((id) => {
                                  const recEmp = state.employees.find((e) => e.id === id);
                                  if (!recEmp) return null;
                                  return (
                                    <option key={id} value={id}>
                                      ★ {recEmp.fullName} ({recEmp.employeeCode})
                                    </option>
                                  );
                                })}
                              </optgroup>
                            )}
                            <optgroup label="All Active Employees">
                              {activeEmployees.map((ae) => (
                                <option key={ae.id} value={ae.id}>
                                  {ae.fullName} ({ae.employeeCode})
                                </option>
                              ))}
                            </optgroup>
                          </select>
                          <button
                            type="button"
                            disabled={busyConflictId !== null}
                            onClick={async () => {
                              setBusyConflictId(c.id);
                              try {
                                await resolveConflict(c.id, defaultRec, true);
                              } finally {
                                setBusyConflictId(null);
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                          >
                            <UserPlus className="h-3.5 w-3.5" />{' '}
                            {busyConflictId === c.id ? 'Assigning...' : 'Assign Backup'}
                          </button>
                          <Link
                            to="/rules"
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                            title="Adjust Brand-Process Staffing Rules"
                          >
                            <Sliders className="h-3.5 w-3.5" /> Adjust Rules
                          </Link>
                        </>
                      )}
                      <button
                        type="button"
                        disabled={busyConflictId !== null}
                        onClick={async () => {
                          setBusyConflictId(c.id);
                          try {
                            await acknowledgeConflict(c.id, 'Acknowledged by manager');
                          } finally {
                            setBusyConflictId(null);
                          }
                        }}
                        className="rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                      >
                        Acknowledge
                      </button>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
