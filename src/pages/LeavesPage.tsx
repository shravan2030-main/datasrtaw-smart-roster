import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CalendarOff,
  Check,
  Plus,
  X,
} from 'lucide-react';
import { useRoster } from '../context/RosterContext';
import type { LeaveStatus, LeaveType } from '../types/roster';
import { ModalDialog } from '../components/ui/ModalDialog';

export const LeavesPage: React.FC = () => {
  const {
    state,
    approveLeave,
    rejectLeave,
    submitLeaveRequest,
    lastLeaveImpact,
    clearLastLeaveImpact,
    resolveConflict,
    apiError,
  } = useRoster();

  const [statusFilter, setStatusFilter] = useState<'all' | LeaveStatus>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submitFailed, setSubmitFailed] = useState(false);
  const [busyActionId, setBusyActionId] = useState<string | null>(null);

  const [empId, setEmpId] = useState(state.employees[1]?.id ?? '');
  const [leaveType, setLeaveType] = useState<LeaveType>('planned');
  const [startDate, setStartDate] = useState('2026-12-22');
  const [endDate, setEndDate] = useState('2026-12-23');
  const [reason, setReason] = useState('');

  const filteredLeaves = useMemo(() => {
    return [...state.leaves]
      .filter((l) => statusFilter === 'all' || l.status === statusFilter)
      .sort((a, b) => {
        if (a.status === 'pending' && b.status !== 'pending') return -1;
        if (b.status === 'pending' && a.status !== 'pending') return 1;
        return a.startDate.localeCompare(b.startDate);
      });
  }, [state.leaves, statusFilter]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!empId || !startDate || !endDate || endDate < startDate) return;
    setSaving(true);
    setSubmitFailed(false);
    try {
      const ok = await submitLeaveRequest({
        employeeId: empId,
        leaveType,
        startDate,
        endDate,
        reason: reason.trim() || 'Requested time off',
      });
      if (ok) {
        setModalOpen(false);
        setReason('');
      } else {
        setSubmitFailed(true);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Live Post-Generation Impact Banner (Section 14 Demo Result) */}
      {lastLeaveImpact && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
              <div>
                <h2 className="text-sm font-semibold text-rose-950">
                  Post-Generation Leave Impact Detected
                </h2>
                <p className="mt-0.5 text-xs text-rose-800">{lastLeaveImpact.summary}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={clearLastLeaveImpact}
              className="rounded p-1 text-rose-500 hover:bg-rose-100"
              aria-label="Dismiss impact notice"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {lastLeaveImpact.newConflicts.length > 0 && (
            <div className="mt-3 space-y-2 border-t border-rose-200 pt-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-rose-900">
                Impacted Brand Processes &amp; Recommended Replacements
              </div>
              {lastLeaveImpact.newConflicts.map((c) => {
                const topRecId = c.recommendedEmployeeIds[0];
                const topRec = state.employees.find((e) => e.id === topRecId);
                return (
                  <div
                    key={c.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-white px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-mono-code font-semibold text-rose-700">{c.date}</span>{' '}
                      <span className="font-semibold text-slate-900">{c.title}</span>
                      <div className="text-[11px] text-slate-600">{c.suggestedResolution}</div>
                    </div>
                    {topRec && (
                      <button
                        type="button"
                        disabled={busyActionId !== null}
                        onClick={async () => {
                          setBusyActionId(c.id);
                          try {
                            await resolveConflict(c.id, topRec.id, true);
                          } finally {
                            setBusyActionId(null);
                          }
                        }}
                        className="shrink-0 rounded-lg bg-indigo-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
                      >
                        {busyActionId === c.id
                          ? 'Assigning...'
                          : `Assign ${topRec.fullName} (All Brand Processes)`}
                      </button>
                    )}
                  </div>
                );
              })}
              <div className="pt-1">
                <Link
                  to="/conflicts"
                  className="inline-flex items-center gap-1 text-xs font-semibold text-rose-800 hover:underline"
                >
                  Inspect all conflicts &amp; choose alternate backups{' '}
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Header & Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex items-center gap-2">
          <CalendarOff className="h-4 w-4 text-slate-500" />
          <span className="text-xs font-medium text-slate-700">Filter Status:</span>
          {(['all', 'pending', 'approved', 'rejected'] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setStatusFilter(s)}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium capitalize ${
                statusFilter === s
                  ? 'bg-slate-900 text-white'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {s}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
        >
          <Plus className="h-3.5 w-3.5" /> New Leave Request
        </button>
      </div>

      {/* Leaves Table */}
      <div
        tabIndex={0}
        role="region"
        aria-label="Leave requests table"
        className="table-wrapper rounded-xl border border-slate-200 bg-white"
      >
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">Employee</th>
              <th className="px-4 py-3">Assigned Brands</th>
              <th className="px-4 py-3">Type</th>
              <th className="px-4 py-3">Dates</th>
              <th className="px-4 py-3">Reason</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredLeaves.map((lv) => {
              const emp = state.employees.find((e) => e.id === lv.employeeId);
              const brands = state.employeeBrandAssignments
                .filter((ba) => ba.employeeId === lv.employeeId)
                .map((ba) => state.brands.find((b) => b.id === ba.brandId)?.name)
                .filter(Boolean);

              return (
                <tr key={lv.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3">
                    <div className="font-semibold text-slate-900">
                      {emp?.fullName ?? lv.employeeId}
                    </div>
                    <div className="text-[11px] text-slate-500">{emp?.employeeCode}</div>
                  </td>
                  <td className="px-4 py-3 text-[11px] text-slate-600">
                    {brands.length > 0 ? brands.join(', ') : 'Pod Standby'}
                  </td>
                  <td className="px-4 py-3 capitalize font-medium text-slate-700">
                    {lv.leaveType.replace('_', '-')}
                  </td>
                  <td className="px-4 py-3 font-mono-code text-[11px] text-slate-700">
                    {lv.startDate} → {lv.endDate}
                  </td>
                  <td className="px-4 py-3 text-slate-600 max-w-xs">{lv.reason}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize ${
                        lv.status === 'approved'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : lv.status === 'pending'
                          ? 'border-amber-200 bg-amber-50 text-amber-700'
                          : 'border-slate-200 bg-slate-100 text-slate-500'
                      }`}
                    >
                      {lv.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    {lv.status === 'pending' ? (
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busyActionId !== null}
                          onClick={async () => {
                            setBusyActionId(lv.id);
                            try {
                              await approveLeave(lv.id);
                            } finally {
                              setBusyActionId(null);
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                        >
                          <Check className="h-3 w-3" />{' '}
                          {busyActionId === lv.id ? 'Approving...' : 'Approve & Revalidate'}
                        </button>
                        <button
                          type="button"
                          disabled={busyActionId !== null}
                          onClick={async () => {
                            setBusyActionId(lv.id);
                            try {
                              await rejectLeave(lv.id);
                            } finally {
                              setBusyActionId(null);
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                        >
                          <X className="h-3 w-3" /> Reject
                        </button>
                      </div>
                    ) : (
                      <span className="text-[11px] text-slate-400">
                        {lv.approvedBy ? `By ${lv.approvedBy}` : '—'}
                      </span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* New Leave Request Modal */}
      <ModalDialog
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Submit Leave or Comp-Off Request"
        subtitle="New requests enter Pending status; approving them automatically updates and revalidates the active roster."
      >
        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          <div>
            <label className="mb-1 block font-medium text-slate-700">Employee</label>
            <select
              value={empId}
              onChange={(e) => setEmpId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
            >
              {state.employees
                .filter((e) => e.employmentStatus !== 'inactive')
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.fullName} ({e.employeeCode})
                  </option>
                ))}
            </select>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block font-medium text-slate-700">Leave Type</label>
              <select
                value={leaveType}
                onChange={(e) => setLeaveType(e.target.value as LeaveType)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              >
                <option value="planned">Planned</option>
                <option value="casual">Casual</option>
                <option value="sick">Sick</option>
                <option value="comp_off">Comp-Off</option>
                <option value="emergency">Emergency</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">Start Date</label>
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">End Date</label>
              <input
                type="date"
                required
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium text-slate-700">Reason</label>
            <textarea
              rows={2}
              required
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
            />
          </div>
          {submitFailed && apiError && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-700">
              {apiError}
            </div>
          )}
          <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
            <button
              type="button"
              disabled={saving}
              onClick={() => setModalOpen(false)}
              className="rounded-lg border border-slate-200 px-3 py-1.5 font-medium text-slate-700 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-indigo-600 px-4 py-1.5 font-medium text-white disabled:opacity-50"
            >
              {saving ? 'Submitting...' : 'Submit Request'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
};
