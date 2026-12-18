import React, { useMemo, useState } from 'react';
import {
  Calendar,
  Edit3,
  Plus,
  Search,
  UserCheck,
  UserMinus,
} from 'lucide-react';
import { useRoster } from '../context/RosterContext';
import type { Employee, EmploymentStatus } from '../types/roster';
import { getMonthLabel, getWeekdayLong } from '../engine';
import { ModalDialog } from '../components/ui/ModalDialog';
import { DayStatusBadge } from '../components/ui/StatusBadge';

export const EmployeesPage: React.FC = () => {
  const {
    state,
    upsertEmployee,
    toggleEmployeeStatus,
    activeAssignments,
    selectedMonth,
    selectedYear,
    apiError,
  } = useRoster();

  const [search, setSearch] = useState('');
  const [podFilter, setPodFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | EmploymentStatus>('all');
  const [brandFilter, setBrandFilter] = useState('all');
  const [processFilter, setProcessFilter] = useState('all');

  const [editingEmp, setEditingEmp] = useState<Employee | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submitFailed, setSubmitFailed] = useState(false);
  const [viewingEmp, setViewingEmp] = useState<Employee | null>(null);

  // Form state
  const [formCode, setFormCode] = useState('');
  const [formName, setFormName] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formPodId, setFormPodId] = useState<string>('');
  const [formDesignation, setFormDesignation] = useState('');
  const [formStatus, setFormStatus] = useState<EmploymentStatus>('active');
  const [formPrefOff, setFormPrefOff] = useState<number>(0);
  const [formJoining, setFormJoining] = useState('2025-01-01');
  const [formHolidayAvail, setFormHolidayAvail] = useState(false);
  const [formRestrictedDays, setFormRestrictedDays] = useState<number[]>([]);
  const [formNotes, setFormNotes] = useState('');
  const [formBrandIds, setFormBrandIds] = useState<
    Array<{ brandId: string; roleType: 'dedicated' | 'shared' | 'backup' }>
  >([]);
  const [formProcessIds, setFormProcessIds] = useState<string[]>([]);

  const openCreateModal = () => {
    setEditingEmp(null);
    setFormCode(`DS-${101 + state.employees.length}`);
    setFormName('');
    setFormEmail('');
    setFormPhone('+91 98201 ');
    setFormPodId(state.pods[0]?.id ?? '');
    setFormDesignation('Operations Specialist');
    setFormStatus('active');
    setFormPrefOff(0);
    setFormJoining('2026-12-01');
    setFormHolidayAvail(false);
    setFormRestrictedDays([]);
    setFormNotes('');
    setFormBrandIds([]);
    setFormProcessIds(['proc-cs']);
    setCreateOpen(true);
  };

  const openEditModal = (emp: Employee) => {
    setEditingEmp(emp);
    setFormCode(emp.employeeCode);
    setFormName(emp.fullName);
    setFormEmail(emp.email);
    setFormPhone(emp.phone);
    setFormPodId(emp.podId ?? '');
    setFormDesignation(emp.designation);
    setFormStatus(emp.employmentStatus);
    setFormPrefOff(emp.preferredWeeklyOff ?? 0);
    setFormJoining(emp.joiningDate);
    setFormHolidayAvail(emp.publicHolidayAvailable);
    setFormRestrictedDays(emp.restrictedDaysOfWeek);
    setFormNotes(emp.availabilityNotes);
    setFormBrandIds(
      state.employeeBrandAssignments
        .filter((ba) => ba.employeeId === emp.id)
        .map((ba) => ({ brandId: ba.brandId, roleType: ba.roleType })),
    );
    setFormProcessIds(
      Array.from(
        new Set(
          state.employeeProcessAssignments
            .filter((pa) => pa.employeeId === emp.id)
            .map((pa) => pa.processId),
        ),
      ),
    );
    setSubmitFailed(false);
    setCreateOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim() || !formEmail.trim()) return;

    setSaving(true);
    setSubmitFailed(false);
    try {
      const ok = await upsertEmployee(
        {
          id: editingEmp?.id,
          employeeCode: formCode.trim(),
          fullName: formName.trim(),
          email: formEmail.trim(),
          phone: formPhone.trim(),
          podId: formPodId || null,
          designation: formDesignation.trim(),
          employmentStatus: formStatus,
          preferredWeeklyOff: formPrefOff,
          joiningDate: formJoining,
          publicHolidayAvailable: formHolidayAvail,
          restrictedDaysOfWeek: formRestrictedDays,
          availabilityNotes: formNotes.trim(),
          compOffBalance: editingEmp?.compOffBalance ?? 0,
        },
        formBrandIds,
        formProcessIds.map((pid) => ({ processId: pid, brandId: null })),
      );
      if (ok) {
        setCreateOpen(false);
      } else {
        setSubmitFailed(true);
      }
    } finally {
      setSaving(false);
    }
  };

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.employees.filter((emp) => {
      if (podFilter !== 'all' && emp.podId !== podFilter) return false;
      if (statusFilter !== 'all' && emp.employmentStatus !== statusFilter) return false;
      if (brandFilter !== 'all') {
        const hasBrand = state.employeeBrandAssignments.some(
          (ba) => ba.employeeId === emp.id && ba.brandId === brandFilter,
        );
        if (!hasBrand) return false;
      }
      if (processFilter !== 'all') {
        const hasProc = state.employeeProcessAssignments.some(
          (pa) => pa.employeeId === emp.id && pa.processId === processFilter,
        );
        if (!hasProc) return false;
      }
      if (q) {
        return (
          emp.fullName.toLowerCase().includes(q) ||
          emp.employeeCode.toLowerCase().includes(q) ||
          emp.email.toLowerCase().includes(q) ||
          emp.designation.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [
    state.employees,
    state.employeeBrandAssignments,
    state.employeeProcessAssignments,
    search,
    podFilter,
    statusFilter,
    brandFilter,
    processFilter,
  ]);

  const toggleBrandLink = (brandId: string) => {
    setFormBrandIds((prev) => {
      if (prev.some((b) => b.brandId === brandId)) {
        return prev.filter((b) => b.brandId !== brandId);
      }
      return [...prev, { brandId, roleType: 'dedicated' }];
    });
  };

  const viewingAssignments = useMemo(() => {
    if (!viewingEmp) return [];
    return activeAssignments
      .filter((a) => a.employeeId === viewingEmp.id)
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [viewingEmp, activeAssignments]);

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" />
            <input
              type="search"
              placeholder="Search name, ID, email..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-56 rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs focus:border-indigo-500 focus:bg-white focus:outline-none"
            />
          </div>

          <select
            value={podFilter}
            onChange={(e) => setPodFilter(e.target.value)}
            aria-label="Filter by pod"
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">All Pods</option>
            {state.pods.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <select
            value={brandFilter}
            onChange={(e) => setBrandFilter(e.target.value)}
            aria-label="Filter by brand"
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">All Brands</option>
            {state.brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>

          <select
            value={processFilter}
            onChange={(e) => setProcessFilter(e.target.value)}
            aria-label="Filter by process"
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">All Processes</option>
            {state.processes.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.code})
              </option>
            ))}
          </select>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | EmploymentStatus)}
            aria-label="Filter by employment status"
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">All Statuses</option>
            <option value="active">Active</option>
            <option value="on_notice">On Notice</option>
            <option value="inactive">Inactive</option>
          </select>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
        >
          <Plus className="h-3.5 w-3.5" /> Add Employee
        </button>
      </div>

      {/* Employees Table */}
      <div
        tabIndex={0}
        role="region"
        aria-label="Employees directory"
        className="table-wrapper rounded-xl border border-slate-200 bg-white"
      >
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-4 py-3">Employee</th>
              <th className="px-4 py-3">Pod &amp; Role</th>
              <th className="px-4 py-3">Assigned Brands</th>
              <th className="px-4 py-3">Processes</th>
              <th className="px-4 py-3">Pref. Off / Holiday</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filteredEmployees.map((emp) => {
              const pod = state.pods.find((p) => p.id === emp.podId);
              const empBrands = state.employeeBrandAssignments.filter(
                (ba) => ba.employeeId === emp.id,
              );
              const empProcs = Array.from(
                new Set(
                  state.employeeProcessAssignments
                    .filter((pa) => pa.employeeId === emp.id)
                    .map((pa) => pa.processId),
                ),
              );
              return (
                <tr key={emp.id} className="hover:bg-slate-50/70">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2">
                      <span className="font-mono-code rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-700">
                        {emp.employeeCode}
                      </span>
                      <div>
                        <button
                          type="button"
                          onClick={() => setViewingEmp(emp)}
                          className="font-semibold text-slate-900 hover:text-indigo-600"
                        >
                          {emp.fullName}
                        </button>
                        <div className="text-[11px] text-slate-500">{emp.email}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-800">{emp.designation}</div>
                    <div className="text-[11px] text-slate-500">{pod?.name ?? 'Unassigned'}</div>
                  </td>
                  <td className="px-4 py-3">
                    {empBrands.length === 0 ? (
                      <span className="text-[11px] text-slate-400">Pod Relief / Standby</span>
                    ) : (
                      <div className="flex flex-wrap gap-1">
                        {empBrands.map((ba) => {
                          const b = state.brands.find((x) => x.id === ba.brandId);
                          return (
                            <span
                              key={ba.id}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[11px] text-slate-700"
                            >
                              {b?.name ?? ba.brandId}
                              {ba.roleType === 'backup' && (
                                <span className="text-[9px] font-semibold uppercase text-indigo-600">
                                  BK
                                </span>
                              )}
                            </span>
                          );
                        })}
                      </div>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap gap-1">
                      {empProcs.map((pid) => {
                        const proc = state.processes.find((p) => p.id === pid);
                        return (
                          <span
                            key={pid}
                            className="font-mono-code rounded bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700"
                          >
                            {proc?.code ?? pid}
                          </span>
                        );
                      })}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="text-slate-800">{getWeekdayLong(emp.preferredWeeklyOff)}</div>
                    <div className="text-[11px] text-slate-500">
                      Holiday: {emp.publicHolidayAvailable ? 'Available' : 'Off'}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-medium capitalize ${
                        emp.employmentStatus === 'active'
                          ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                          : emp.employmentStatus === 'on_notice'
                          ? 'border-amber-200 bg-amber-50 text-amber-700'
                          : 'border-slate-200 bg-slate-100 text-slate-500'
                      }`}
                    >
                      {emp.employmentStatus.replace('_', ' ')}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => setViewingEmp(emp)}
                        title="View Profile & Schedule"
                        className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-indigo-600"
                      >
                        <Calendar className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(emp)}
                        title="Edit Employee"
                        className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleEmployeeStatus(emp.id)}
                        title={
                          emp.employmentStatus === 'inactive'
                            ? 'Reactivate Employee'
                            : 'Deactivate Employee'
                        }
                        className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-rose-600"
                      >
                        {emp.employmentStatus === 'inactive' ? (
                          <UserCheck className="h-3.5 w-3.5" />
                        ) : (
                          <UserMinus className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Add / Edit Employee Modal */}
      <ModalDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={editingEmp ? `Edit Employee — ${editingEmp.fullName}` : 'Add New Employee'}
        subtitle="Configure employee profile, pod membership, brand ownership, and process skills."
      >
        <form onSubmit={handleSave} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block font-medium text-slate-700">Employee ID</label>
              <input
                required
                value={formCode}
                onChange={(e) => setFormCode(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block font-medium text-slate-700">Full Name</label>
              <input
                required
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block font-medium text-slate-700">Email</label>
              <input
                required
                type="email"
                value={formEmail}
                onChange={(e) => setFormEmail(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">Phone Number</label>
              <input
                value={formPhone}
                onChange={(e) => setFormPhone(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block font-medium text-slate-700">Operational Pod</label>
              <select
                value={formPodId}
                onChange={(e) => setFormPodId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              >
                <option value="">Unassigned</option>
                {state.pods.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">Designation</label>
              <input
                required
                value={formDesignation}
                onChange={(e) => setFormDesignation(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">Employment Status</label>
              <select
                value={formStatus}
                onChange={(e) => setFormStatus(e.target.value as EmploymentStatus)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              >
                <option value="active">Active</option>
                <option value="on_notice">On Notice</option>
                <option value="inactive">Inactive</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block font-medium text-slate-700">Preferred Weekly Off</label>
              <select
                value={formPrefOff}
                onChange={(e) => setFormPrefOff(Number(e.target.value))}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              >
                {[0, 1, 2, 3, 4, 5, 6].map((d) => (
                  <option key={d} value={d}>
                    {getWeekdayLong(d)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">Joining Date</label>
              <input
                type="date"
                value={formJoining}
                onChange={(e) => setFormJoining(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
            </div>
            <div className="flex items-end pb-1">
              <label className="inline-flex items-center gap-2 font-medium text-slate-700">
                <input
                  type="checkbox"
                  checked={formHolidayAvail}
                  onChange={(e) => setFormHolidayAvail(e.target.checked)}
                />
                Available on Public Holidays
              </label>
            </div>
          </div>

          <div>
            <span className="mb-1 block font-medium text-slate-700">
              Restricted Days (Cannot Work)
            </span>
            <div className="flex flex-wrap gap-2">
              {[0, 1, 2, 3, 4, 5, 6].map((d) => {
                const checked = formRestrictedDays.includes(d);
                return (
                  <label
                    key={d}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2 py-1 ${
                      checked
                        ? 'border-rose-300 bg-rose-50 text-rose-700'
                        : 'border-slate-200 bg-slate-50 text-slate-600'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setFormRestrictedDays((prev) =>
                          prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d],
                        )
                      }
                    />
                    {getWeekdayLong(d).slice(0, 3)}
                  </label>
                );
              })}
            </div>
          </div>

          <div>
            <span className="mb-1 block font-medium text-slate-700">Assigned Processes</span>
            <div className="flex flex-wrap gap-2">
              {state.processes.map((proc) => {
                const checked = formProcessIds.includes(proc.id);
                return (
                  <label
                    key={proc.id}
                    className={`inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-2.5 py-1 ${
                      checked
                        ? 'border-indigo-300 bg-indigo-50 text-indigo-700'
                        : 'border-slate-200 bg-white text-slate-700'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setFormProcessIds((prev) =>
                          prev.includes(proc.id)
                            ? prev.filter((x) => x !== proc.id)
                            : [...prev, proc.id],
                        )
                      }
                    />
                    {proc.name} ({proc.code})
                  </label>
                );
              })}
            </div>
          </div>

          <div>
            <span className="mb-1 block font-medium text-slate-700">
              Assigned Brands &amp; Role Type
            </span>
            <div className="max-h-36 space-y-1.5 overflow-y-auto rounded-lg border border-slate-200 p-2">
              {state.brands.map((brand) => {
                const link = formBrandIds.find((b) => b.brandId === brand.id);
                return (
                  <div key={brand.id} className="flex items-center justify-between">
                    <label className="inline-flex cursor-pointer items-center gap-2 text-slate-700">
                      <input
                        type="checkbox"
                        checked={Boolean(link)}
                        onChange={() => toggleBrandLink(brand.id)}
                      />
                      {brand.name}
                    </label>
                    {link && (
                      <select
                        value={link.roleType}
                        onChange={(e) =>
                          setFormBrandIds((prev) =>
                            prev.map((x) =>
                              x.brandId === brand.id
                                ? { ...x, roleType: e.target.value as 'dedicated' | 'shared' | 'backup' }
                                : x,
                            ),
                          )
                        }
                        className="rounded border border-slate-200 px-1.5 py-0.5 text-[11px]"
                      >
                        <option value="dedicated">Dedicated</option>
                        <option value="shared">Shared</option>
                        <option value="backup">Backup</option>
                      </select>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div>
            <label className="mb-1 block font-medium text-slate-700">Availability Notes</label>
            <textarea
              rows={2}
              value={formNotes}
              onChange={(e) => setFormNotes(e.target.value)}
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
              onClick={() => setCreateOpen(false)}
              className="rounded-lg border border-slate-200 px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-indigo-600 px-4 py-1.5 font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {saving ? 'Saving...' : editingEmp ? 'Save Changes' : 'Create Employee'}
            </button>
          </div>
        </form>
      </ModalDialog>

      {/* View Individual Employee Profile & Schedule Modal */}
      <ModalDialog
        open={Boolean(viewingEmp)}
        onClose={() => setViewingEmp(null)}
        title={viewingEmp ? `${viewingEmp.fullName} (${viewingEmp.employeeCode})` : 'Employee Profile'}
        subtitle={
          viewingEmp
            ? `${viewingEmp.designation} • ${getMonthLabel(selectedYear, selectedMonth)} Schedule`
            : undefined
        }
        maxWidthClass="max-w-3xl"
      >
        {viewingEmp && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-4">
              <div>
                <div className="text-[11px] text-slate-500">Phone</div>
                <div className="font-medium text-slate-900">{viewingEmp.phone}</div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Joining Date</div>
                <div className="font-medium text-slate-900">{viewingEmp.joiningDate}</div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Preferred Off</div>
                <div className="font-medium text-slate-900">
                  {getWeekdayLong(viewingEmp.preferredWeeklyOff)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-slate-500">Comp-Off Balance</div>
                <div className="font-medium text-slate-900">{viewingEmp.compOffBalance} day(s)</div>
              </div>
            </div>

            <div>
              <h3 className="mb-2 font-semibold text-slate-900">
                Monthly Daily Schedule ({getMonthLabel(selectedYear, selectedMonth)})
              </h3>
              {viewingAssignments.length === 0 ? (
                <div className="rounded-lg border border-slate-200 p-4 text-slate-500">
                  No generated schedule for {getMonthLabel(selectedYear, selectedMonth)} yet.
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 md:grid-cols-7">
                  {viewingAssignments.map((a) => (
                    <div
                      key={a.id}
                      className="rounded-lg border border-slate-200 p-2 text-[11px]"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-mono-code font-semibold text-slate-700">
                          {a.date.slice(5)}
                        </span>
                        <DayStatusBadge status={a.status} compact />
                      </div>
                      <div className="mt-1 space-y-0.5 text-[10px] text-slate-600">
                        {a.allocations.length === 0 ? (
                          <span className="text-slate-400">
                            {a.status === 'working' ? 'Pod Standby' : a.status.replace('_', ' ')}
                          </span>
                        ) : (
                          a.allocations.map((al, i) => {
                            const b = state.brands.find((x) => x.id === al.brandId);
                            const p = state.processes.find((x) => x.id === al.processId);
                            return (
                              <div key={i} className="truncate">
                                {b?.brandCode.replace('BRD-', '')}:{p?.code}
                              </div>
                            );
                          })
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </ModalDialog>
    </div>
  );
};
