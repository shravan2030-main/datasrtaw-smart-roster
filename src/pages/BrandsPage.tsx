import React, { useMemo, useState } from 'react';
import { Building2, Edit3, Plus, Search, Users } from 'lucide-react';
import { useRoster } from '../context/RosterContext';
import type { Brand } from '../types/roster';
import { ModalDialog } from '../components/ui/ModalDialog';
import { CalendarBadge } from '../components/ui/StatusBadge';

export const BrandsPage: React.FC = () => {
  const { state, upsertBrand, toggleBrandActive, apiError } = useRoster();

  const [search, setSearch] = useState('');
  const [podFilter, setPodFilter] = useState('all');
  const [ownershipFilter, setOwnershipFilter] = useState<'all' | 'single' | 'multi'>('all');

  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [submitFailed, setSubmitFailed] = useState(false);
  const [editingBrand, setEditingBrand] = useState<Brand | null>(null);

  // Form fields
  const [formCode, setFormCode] = useState('');
  const [formName, setFormName] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formPodId, setFormPodId] = useState('');
  const [formTier, setFormTier] = useState<'enterprise' | 'growth' | 'standard'>('standard');
  const [formActive, setFormActive] = useState(true);
  const [formEmpLinks, setFormEmpLinks] = useState<
    Array<{ employeeId: string; roleType: 'dedicated' | 'shared' | 'backup' }>
  >([]);
  const [formProcMap, setFormProcMap] = useState<Array<{ employeeId: string; processId: string }>>(
    [],
  );

  // Compute 80/20 stats across active brands
  const ownershipStats = useMemo(() => {
    const activeBrands = state.brands.filter((b) => b.isActive);
    let single = 0;
    let multi = 0;
    for (const b of activeBrands) {
      const primaryCount = state.employeeBrandAssignments.filter(
        (ba) => ba.brandId === b.id && ba.roleType !== 'backup',
      ).length;
      if (primaryCount <= 1) single++;
      else multi++;
    }
    const total = activeBrands.length || 1;
    return {
      single,
      multi,
      total: activeBrands.length,
      singlePct: Math.round((single / total) * 100),
      multiPct: Math.round((multi / total) * 100),
    };
  }, [state.brands, state.employeeBrandAssignments]);

  const filteredBrands = useMemo(() => {
    const q = search.trim().toLowerCase();
    return state.brands.filter((b) => {
      if (podFilter !== 'all' && b.podId !== podFilter) return false;
      const primaryCount = state.employeeBrandAssignments.filter(
        (ba) => ba.brandId === b.id && ba.roleType !== 'backup',
      ).length;
      if (ownershipFilter === 'single' && primaryCount > 1) return false;
      if (ownershipFilter === 'multi' && primaryCount <= 1) return false;
      if (q) {
        return (
          b.name.toLowerCase().includes(q) ||
          b.brandCode.toLowerCase().includes(q) ||
          b.description.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [state.brands, state.employeeBrandAssignments, search, podFilter, ownershipFilter]);

  const openCreateModal = () => {
    setEditingBrand(null);
    setFormCode(`BRD-${String(state.brands.length + 1).padStart(2, '0')}`);
    setFormName('');
    setFormDesc('');
    setFormPodId(state.pods[0]?.id ?? '');
    setFormTier('standard');
    setFormActive(true);
    setFormEmpLinks([]);
    setFormProcMap([]);
    setModalOpen(true);
  };

  const openEditModal = (brand: Brand) => {
    setEditingBrand(brand);
    setFormCode(brand.brandCode);
    setFormName(brand.name);
    setFormDesc(brand.description);
    setFormPodId(brand.podId ?? '');
    setFormTier(brand.tier);
    setFormActive(brand.isActive);
    const links = state.employeeBrandAssignments
      .filter((ba) => ba.brandId === brand.id)
      .map((ba) => ({ employeeId: ba.employeeId, roleType: ba.roleType }));
    setFormEmpLinks(links);

    // Load explicit brand-scoped process assignments (or fall back to global skills for those employees)
    const explicit = state.employeeProcessAssignments.filter((pa) => pa.brandId === brand.id);
    if (explicit.length > 0) {
      setFormProcMap(explicit.map((pa) => ({ employeeId: pa.employeeId, processId: pa.processId })));
    } else {
      const derived: Array<{ employeeId: string; processId: string }> = [];
      for (const l of links) {
        const globals = state.employeeProcessAssignments.filter(
          (pa) => pa.employeeId === l.employeeId && pa.brandId === null,
        );
        for (const g of globals) {
          derived.push({ employeeId: l.employeeId, processId: g.processId });
        }
      }
      setFormProcMap(derived);
    }
    setSubmitFailed(false);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formName.trim()) return;
    setSaving(true);
    setSubmitFailed(false);
    try {
      const ok = await upsertBrand(
        {
          id: editingBrand?.id,
          brandCode: formCode.trim(),
          name: formName.trim(),
          description: formDesc.trim(),
          podId: formPodId || null,
          tier: formTier,
          isActive: formActive,
        },
        formEmpLinks,
        formProcMap,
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

  const toggleEmp = (empId: string) => {
    setFormEmpLinks((prev) => {
      if (prev.some((x) => x.employeeId === empId)) {
        setFormProcMap((pm) => pm.filter((p) => p.employeeId !== empId));
        return prev.filter((x) => x.employeeId !== empId);
      }
      return [...prev, { employeeId: empId, roleType: prev.length === 0 ? 'dedicated' : 'shared' }];
    });
  };

  const toggleEmpProcess = (empId: string, procId: string) => {
    setFormProcMap((prev) => {
      const exists = prev.some((x) => x.employeeId === empId && x.processId === procId);
      if (exists) {
        return prev.filter((x) => !(x.employeeId === empId && x.processId === procId));
      }
      return [...prev, { employeeId: empId, processId: procId }];
    });
  };

  return (
    <div className="space-y-4">
      {/* 80/20 Staffing Model Summary */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Active Brands</div>
          <div className="mt-1 text-xl font-semibold text-slate-900">{ownershipStats.total}</div>
          <div className="text-[11px] text-slate-500">Distributed across 4 operational pods</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Single-Resource Brands</div>
          <div className="mt-1 text-xl font-semibold text-indigo-700">
            {ownershipStats.single} ({ownershipStats.singlePct}%)
          </div>
          <div className="text-[11px] text-slate-500">1 dedicated owner for all processes</div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Multi-Resource Brands</div>
          <div className="mt-1 text-xl font-semibold text-emerald-700">
            {ownershipStats.multi} ({ownershipStats.multiPct}%)
          </div>
          <div className="text-[11px] text-slate-500">2–3 specialists (separate &amp; shared CS)</div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-slate-400" />
            <input
              type="search"
              placeholder="Search brand..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-52 rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs"
            />
          </div>
          <select
            value={podFilter}
            onChange={(e) => setPodFilter(e.target.value)}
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
            value={ownershipFilter}
            onChange={(e) => setOwnershipFilter(e.target.value as 'all' | 'single' | 'multi')}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">All Ownership Models</option>
            <option value="single">Single-Resource (80%)</option>
            <option value="multi">Multi-Resource (20%)</option>
          </select>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
        >
          <Plus className="h-3.5 w-3.5" /> Add Brand
        </button>
      </div>

      {/* Brands Grid */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        {filteredBrands.map((brand) => {
          const pod = state.pods.find((p) => p.id === brand.podId);
          const empLinks = state.employeeBrandAssignments.filter((ba) => ba.brandId === brand.id);
          const rules = state.brandProcessRules.filter((r) => r.brandId === brand.id && r.isActive);
          const primaryCount = empLinks.filter((l) => l.roleType !== 'backup').length;

          return (
            <div
              key={brand.id}
              className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-4"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono-code rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
                        {brand.brandCode}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                          primaryCount <= 1
                            ? 'bg-slate-100 text-slate-700'
                            : 'bg-indigo-50 text-indigo-700'
                        }`}
                      >
                        {primaryCount <= 1 ? 'Single-Resource' : 'Multi-Resource'}
                      </span>
                    </div>
                    <h3 className="mt-1.5 flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                      <Building2 className="h-4 w-4 text-slate-400" />
                      {brand.name}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => openEditModal(brand)}
                    className="rounded-lg border border-slate-200 p-1.5 text-slate-500 hover:bg-slate-50 hover:text-slate-900"
                    title="Edit Brand & Assignments"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                  </button>
                </div>

                <p className="mt-1.5 text-xs text-slate-500">{brand.description}</p>
                <div className="mt-2 text-[11px] font-medium text-slate-600">
                  Pod: {pod?.name ?? 'Unassigned'}
                </div>

                {/* Assigned Employees */}
                <div className="mt-3 border-t border-slate-100 pt-3">
                  <div className="mb-1.5 flex items-center gap-1 text-[11px] font-semibold text-slate-700">
                    <Users className="h-3.5 w-3.5 text-slate-400" /> Assigned Employees
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {empLinks.map((link) => {
                      const emp = state.employees.find((e) => e.id === link.employeeId);
                      const scopedProcs = state.employeeProcessAssignments
                        .filter(
                          (pa) =>
                            pa.employeeId === link.employeeId &&
                            (pa.brandId === brand.id || pa.brandId === null),
                        )
                        .map((pa) => state.processes.find((p) => p.id === pa.processId)?.code)
                        .filter(Boolean);

                      return (
                        <div
                          key={link.id}
                          className="rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px]"
                        >
                          <span className="font-medium text-slate-800">
                            {emp?.fullName ?? link.employeeId}
                          </span>
                          <span className="ml-1 text-[10px] text-slate-500">
                            ({link.roleType} • {Array.from(new Set(scopedProcs)).join('/')})
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Process Calendars */}
                <div className="mt-3 border-t border-slate-100 pt-3">
                  <div className="mb-1.5 text-[11px] font-semibold text-slate-700">
                    Process Operating Rules
                  </div>
                  <div className="space-y-1.5">
                    {rules.map((r) => {
                      const proc = state.processes.find((p) => p.id === r.processId);
                      return (
                        <div
                          key={r.id}
                          className="flex items-center justify-between gap-2 text-[11px]"
                        >
                          <span className="font-medium text-slate-700">
                            {proc?.code} (min {r.minDailyStaffing})
                          </span>
                          <CalendarBadge calendar={r.operatingCalendar} />
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-2.5 text-[11px]">
                <span className={brand.isActive ? 'text-emerald-700 font-medium' : 'text-slate-400'}>
                  {brand.isActive ? 'Active Account' : 'Inactive'}
                </span>
                <button
                  type="button"
                  onClick={() => toggleBrandActive(brand.id)}
                  className="text-slate-500 hover:text-slate-800"
                >
                  {brand.isActive ? 'Deactivate' : 'Activate'}
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Add / Edit Brand Modal */}
      <ModalDialog
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title={editingBrand ? `Edit Brand — ${editingBrand.name}` : 'Add D2C Brand'}
        subtitle="Manage brand details, assigned employees, and per-employee process ownership."
        maxWidthClass="max-w-3xl"
      >
        <form onSubmit={handleSave} className="space-y-4 text-xs">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block font-medium text-slate-700">Brand Code</label>
              <input
                required
                value={formCode}
                onChange={(e) => setFormCode(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1 block font-medium text-slate-700">Brand Name</label>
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
              <label className="mb-1 block font-medium text-slate-700">Operational Pod</label>
              <select
                value={formPodId}
                onChange={(e) => setFormPodId(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              >
                {state.pods.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-slate-700">Account Tier</label>
              <select
                value={formTier}
                onChange={(e) =>
                  setFormTier(e.target.value as 'enterprise' | 'growth' | 'standard')
                }
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
              >
                <option value="standard">Standard</option>
                <option value="growth">Growth</option>
                <option value="enterprise">Enterprise</option>
              </select>
            </div>
          </div>

          <div>
            <label className="mb-1 block font-medium text-slate-700">Description</label>
            <textarea
              rows={2}
              value={formDesc}
              onChange={(e) => setFormDesc(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5"
            />
          </div>

          <div>
            <span className="mb-1 block font-medium text-slate-700">
              Employee &amp; Process Assignments for this Brand
            </span>
            <div className="max-h-60 space-y-2 overflow-y-auto rounded-lg border border-slate-200 p-2.5">
              {state.employees
                .filter((e) => e.employmentStatus !== 'inactive')
                .map((emp) => {
                  const link = formEmpLinks.find((l) => l.employeeId === emp.id);
                  return (
                    <div
                      key={emp.id}
                      className={`rounded-lg border p-2 ${
                        link ? 'border-indigo-200 bg-indigo-50/40' : 'border-slate-100'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-800">
                          <input
                            type="checkbox"
                            checked={Boolean(link)}
                            onChange={() => toggleEmp(emp.id)}
                          />
                          {emp.fullName} ({emp.employeeCode})
                        </label>
                        {link && (
                          <select
                            value={link.roleType}
                            onChange={(e) =>
                              setFormEmpLinks((prev) =>
                                prev.map((x) =>
                                  x.employeeId === emp.id
                                    ? {
                                        ...x,
                                        roleType: e.target.value as 'dedicated' | 'shared' | 'backup',
                                      }
                                    : x,
                                ),
                              )
                            }
                            className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px]"
                          >
                            <option value="dedicated">Dedicated</option>
                            <option value="shared">Shared</option>
                            <option value="backup">Backup</option>
                          </select>
                        )}
                      </div>

                      {link && (
                        <div className="mt-2 flex flex-wrap gap-2 pl-5">
                          {state.processes.map((proc) => {
                            const hasProc = formProcMap.some(
                              (pm) => pm.employeeId === emp.id && pm.processId === proc.id,
                            );
                            return (
                              <label
                                key={proc.id}
                                className="inline-flex cursor-pointer items-center gap-1 text-[11px] text-slate-700"
                              >
                                <input
                                  type="checkbox"
                                  checked={hasProc}
                                  onChange={() => toggleEmpProcess(emp.id, proc.id)}
                                />
                                {proc.code}
                              </label>
                            );
                          })}
                        </div>
                      )}
                    </div>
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
              className="rounded-lg bg-indigo-600 px-4 py-1.5 font-medium text-white hover:bg-indigo-700 disabled:opacity-50"
            >
              {saving ? 'Saving...' : 'Save Brand'}
            </button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
};
