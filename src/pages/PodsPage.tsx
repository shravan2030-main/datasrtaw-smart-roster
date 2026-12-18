import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Briefcase, CalendarDays, Edit3, Plus, ShieldCheck } from 'lucide-react';
import { useRoster } from '../context/RosterContext';
import type { Pod } from '../types/roster';
import { validateRosterPeriod } from '../engine';
import { ModalDialog } from '../components/ui/ModalDialog';

export const PodsPage: React.FC = () => {
  const { state, upsertPod, activeRosterPeriod, activeAssignments, setSelectedScope, apiError } =
    useRoster();
  const navigate = useNavigate();

  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submitFailed, setSubmitFailed] = useState(false);
  const [editing, setEditing] = useState<Pod | null>(null);

  const [name, setName] = useState('');
  const [desc, setDesc] = useState('');
  const [leadId, setLeadId] = useState('');
  const [color, setColor] = useState('#4f46e5');
  const [memberIds, setMemberIds] = useState<string[]>([]);

  const validation = useMemo(() => {
    if (!activeRosterPeriod) return null;
    return validateRosterPeriod({
      rosterPeriod: activeRosterPeriod,
      assignments: activeAssignments,
      state,
    });
  }, [activeRosterPeriod, activeAssignments, state]);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setDesc('');
    setLeadId(state.employees[0]?.id ?? '');
    setColor('#4f46e5');
    setMemberIds([]);
    setModalOpen(true);
  };

  const openEdit = (pod: Pod) => {
    setEditing(pod);
    setName(pod.name);
    setDesc(pod.description);
    setLeadId(pod.leadEmployeeId ?? '');
    setColor(pod.color);
    setMemberIds(state.employees.filter((e) => e.podId === pod.id).map((e) => e.id));
    setSubmitFailed(false);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setSubmitFailed(false);
    try {
      const ok = await upsertPod(
        {
          id: editing?.id,
          name: name.trim(),
          description: desc.trim(),
          leadEmployeeId: leadId || null,
          color,
          isActive: true,
        },
        memberIds,
      );
      if (ok) {
        setModalOpen(false);
      } else {
        setSubmitFailed(true);
      }
    } finally {
      setSaving(false);
    }
  };

  const openPodRoster = (podId: string) => {
    setSelectedScope('company', null);
    navigate(`/roster?view=pod&podId=${podId}`);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-4">
        <div className="text-xs text-slate-600">
          Operational pods group brand specialists under a dedicated Pod Lead with cross-trained
          backup floaters.
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
        >
          <Plus className="h-3.5 w-3.5" /> Create Pod
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {state.pods.map((pod) => {
          const lead = state.employees.find((e) => e.id === pod.leadEmployeeId);
          const members = state.employees.filter((e) => e.podId === pod.id);
          const activeMembers = members.filter((m) => m.employmentStatus !== 'inactive');
          const brands = state.brands.filter((b) => b.podId === pod.id && b.isActive);
          const brandIdSet = new Set(brands.map((b) => b.id));

          const podCells =
            validation?.coverageMatrix.filter((c) => c.isOperating && brandIdSet.has(c.brandId)) ??
            [];
          const covPct =
            podCells.length > 0
              ? Math.round(
                  (podCells.filter((c) => c.status === 'covered').length / podCells.length) * 1000,
                ) / 10
              : 100;

          return (
            <div key={pod.id} className="rounded-xl border border-slate-200 bg-white p-5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <div
                    className="flex h-9 w-9 items-center justify-center rounded-lg text-white"
                    style={{ backgroundColor: pod.color }}
                  >
                    <Briefcase className="h-4 w-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">{pod.name}</h3>
                    <p className="text-xs text-slate-500">{pod.description}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => openPodRoster(pod.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50 px-2.5 py-1 text-[11px] font-medium text-indigo-700 hover:bg-indigo-100"
                  >
                    <CalendarDays className="h-3 w-3" /> Pod Roster
                  </button>
                  <button
                    type="button"
                    onClick={() => openEdit(pod)}
                    className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-3 gap-3 rounded-lg border border-slate-100 bg-slate-50 p-3 text-xs">
                <div>
                  <div className="text-[11px] text-slate-500">Pod Lead</div>
                  <div className="mt-0.5 flex items-center gap-1 font-semibold text-slate-900">
                    <ShieldCheck className="h-3.5 w-3.5 text-indigo-600" />
                    {lead?.fullName ?? 'Unassigned'}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Team Size</div>
                  <div className="mt-0.5 font-semibold text-slate-900">
                    {activeMembers.length} active ({members.length} total)
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Pod Coverage</div>
                  <div className="mt-0.5 font-semibold text-emerald-700">
                    {covPct}% ({brands.length} brands)
                  </div>
                </div>
              </div>

              <div className="mt-3">
                <div className="mb-1.5 text-[11px] font-semibold text-slate-600">
                  Team Roster Members
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {members.map((m) => (
                    <span
                      key={m.id}
                      className={`rounded-md border px-2 py-0.5 text-[11px] ${
                        m.id === pod.leadEmployeeId
                          ? 'border-indigo-200 bg-indigo-50 font-medium text-indigo-800'
                          : m.employmentStatus === 'inactive'
                          ? 'border-slate-200 bg-slate-100 text-slate-400 line-through'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      {m.fullName}
                      {m.id === pod.leadEmployeeId ? ' (Lead)' : ''}
                    </span>
                  ))}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <ModalDialog
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editing ? `Edit Pod — ${editing.name}` : 'Create Operational Pod'}
      >
        <form onSubmit={handleSave} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <div className="sm:col-span-3">
              <label className="mb-1 block font-medium text-slate-700">Pod Name</label>
              <input
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">Accent Color</label>
              <input
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="h-8 w-full rounded border border-slate-300"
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

          <div>
            <label className="mb-1 block font-medium text-slate-700">Pod Lead</label>
            <select
              value={leadId}
              onChange={(e) => setLeadId(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
            >
              <option value="">Select Lead</option>
              {state.employees
                .filter((e) => e.employmentStatus !== 'inactive')
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.fullName} ({e.employeeCode})
                  </option>
                ))}
            </select>
          </div>

          <div>
            <span className="mb-1 block font-medium text-slate-700">Assign Pod Members</span>
            <div className="max-h-48 grid grid-cols-2 gap-1.5 overflow-y-auto rounded-lg border border-slate-200 p-2">
              {state.employees.map((e) => {
                const checked = memberIds.includes(e.id) || e.id === leadId;
                return (
                  <label key={e.id} className="inline-flex cursor-pointer items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setMemberIds((prev) =>
                          prev.includes(e.id) ? prev.filter((x) => x !== e.id) : [...prev, e.id],
                        )
                      }
                    />
                    <span className="truncate">{e.fullName}</span>
                  </label>
                );
              })}
            </div>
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
              {saving ? 'Saving...' : 'Save Pod'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
};
