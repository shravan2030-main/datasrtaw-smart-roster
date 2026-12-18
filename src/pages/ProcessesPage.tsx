import React, { useState } from 'react';
import { Cpu, Edit3, Plus } from 'lucide-react';
import { useRoster } from '../context/RosterContext';
import type { OperatingCalendarType, Process } from '../types/roster';
import { ModalDialog } from '../components/ui/ModalDialog';
import { CalendarBadge } from '../components/ui/StatusBadge';

export const ProcessesPage: React.FC = () => {
  const { state, upsertProcess, apiError } = useRoster();
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submitFailed, setSubmitFailed] = useState(false);
  const [editing, setEditing] = useState<Process | null>(null);

  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [defaultCal, setDefaultCal] = useState<OperatingCalendarType>('MON_SAT_EXCL_HOLIDAYS');
  const [defaultMin, setDefaultMin] = useState(1);
  const [isActive, setIsActive] = useState(true);

  const openCreate = () => {
    setEditing(null);
    setCode('');
    setName('');
    setDesc('');
    setDefaultCal('MON_SAT_EXCL_HOLIDAYS');
    setDefaultMin(1);
    setIsActive(true);
    setModalOpen(true);
  };

  const openEdit = (p: Process) => {
    setEditing(p);
    setCode(p.code);
    setName(p.name);
    setDesc(p.description);
    setDefaultCal(p.defaultCalendar);
    setDefaultMin(p.defaultMinStaffing);
    setIsActive(p.isActive);
    setSubmitFailed(false);
    setModalOpen(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!code.trim() || !name.trim()) return;
    setSaving(true);
    setSubmitFailed(false);
    try {
      const ok = await upsertProcess({
        id: editing?.id,
        code: code.trim().toUpperCase(),
        name: name.trim(),
        description: desc.trim(),
        defaultCalendar: defaultCal,
        defaultMinStaffing: Math.max(1, defaultMin),
        isActive,
      });
      if (ok) {
        setModalOpen(false);
      } else {
        setSubmitFailed(true);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-4">
        <div className="text-xs text-slate-600">
          Operational processes define service lines across brands. Each brand can override a
          process&apos;s operating calendar and minimum daily staffing in{' '}
          <span className="font-semibold text-slate-800">Working Rules</span>.
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
        >
          <Plus className="h-3.5 w-3.5" /> Add Process
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {state.processes.map((proc) => {
          const rules = state.brandProcessRules.filter((r) => r.processId === proc.id && r.isActive);
          const assignedEmployees = Array.from(
            new Set(
              state.employeeProcessAssignments
                .filter((pa) => pa.processId === proc.id)
                .map((pa) => pa.employeeId),
            ),
          );

          return (
            <div key={proc.id} className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700">
                    <Cpu className="h-4 w-4" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono-code rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                        {proc.code}
                      </span>
                      <h3 className="text-sm font-semibold text-slate-900">{proc.name}</h3>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">{proc.description}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => openEdit(proc)}
                  className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                </button>
              </div>

              <div className="mt-4 grid grid-cols-3 gap-2 rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs">
                <div>
                  <div className="text-[11px] text-slate-500">Default Calendar</div>
                  <div className="mt-1">
                    <CalendarBadge calendar={proc.defaultCalendar} />
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Default Min Staff</div>
                  <div className="mt-1 font-semibold text-slate-900">
                    {proc.defaultMinStaffing} / day
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Qualified Staff</div>
                  <div className="mt-1 font-semibold text-slate-900">
                    {assignedEmployees.length} employees
                  </div>
                </div>
              </div>

              <div className="mt-4">
                <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Brand-Specific Operating Calendars ({rules.length} brands)
                </div>
                <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
                  {rules.map((r) => {
                    const b = state.brands.find((x) => x.id === r.brandId);
                    return (
                      <div
                        key={r.id}
                        className="flex items-center justify-between rounded-md border border-slate-100 px-2.5 py-1.5 text-xs"
                      >
                        <span className="font-medium text-slate-800">
                          {b?.name ?? r.brandId}{' '}
                          <span className="text-[11px] text-slate-400">
                            (min {r.minDailyStaffing})
                          </span>
                        </span>
                        <CalendarBadge calendar={r.operatingCalendar} />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <ModalDialog
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit Process — ${editing.name}` : 'Add Operational Process'}
      >
        <form onSubmit={handleSubmit} className="space-y-4 text-xs">
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block font-medium text-slate-700">Process Code</label>
              <input
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="e.g. CS"
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
            </div>
            <div className="col-span-2">
              <label className="mb-1 block font-medium text-slate-700">Process Name</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block font-medium text-slate-700">Description</label>
            <textarea
              rows={2}
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium text-slate-700">Default Calendar</label>
              <select
                value={defaultCal}
                onChange={(e) => setDefaultCal(e.target.value as OperatingCalendarType)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              >
                <option value="365_DAYS">365-Day (Incl. Sun &amp; Holidays)</option>
                <option value="DAILY_EXCL_HOLIDAYS">7-Day (Excl. Holidays)</option>
                <option value="MON_SAT_EXCL_HOLIDAYS">Mon–Sat (Sun &amp; Holidays Off)</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">Default Min Staffing</label>
              <input
                type="number"
                min={1}
                value={defaultMin}
                onChange={(e) => setDefaultMin(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
            </div>
          </div>
          <label className="inline-flex items-center gap-2 font-medium text-slate-700">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
            />
            Process Active
          </label>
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
              {saving ? 'Saving...' : 'Save Process'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
};
