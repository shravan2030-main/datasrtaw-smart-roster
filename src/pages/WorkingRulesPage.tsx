import React, { useState } from 'react';
import { Calendar, Plus, Sliders, Trash2 } from 'lucide-react';
import { useRoster } from '../context/RosterContext';
import type { OperatingCalendarType } from '../types/roster';
import { CalendarBadge } from '../components/ui/StatusBadge';

export const WorkingRulesPage: React.FC = () => {
  const {
    state,
    upsertBrandProcessRule,
    deleteBrandProcessRule,
    addPublicHoliday,
    deletePublicHoliday,
    addAvailabilityOverride,
    deleteAvailabilityOverride,
  } = useRoster();

  const [brandFilter, setBrandFilter] = useState('all');

  // Add Rule state
  const [newRuleBrand, setNewRuleBrand] = useState(state.brands[0]?.id ?? '');
  const [newRuleProc, setNewRuleProc] = useState(state.processes[0]?.id ?? '');
  const [newRuleCal, setNewRuleCal] = useState<OperatingCalendarType>('MON_SAT_EXCL_HOLIDAYS');
  const [newRuleMin, setNewRuleMin] = useState(1);

  // Add Holiday state
  const [holDate, setHolDate] = useState('2026-12-31');
  const [holName, setHolName] = useState('');

  // Add Availability Override state
  const [ovEmpId, setOvEmpId] = useState(state.employees[0]?.id ?? '');
  const [ovDate, setOvDate] = useState('2026-12-25');
  const [ovStatus, setOvStatus] = useState<'unavailable' | 'available_override' | 'comp_off'>(
    'available_override',
  );
  const [ovReason, setOvReason] = useState('');

  const filteredRules = state.brandProcessRules.filter(
    (r) => brandFilter === 'all' || r.brandId === brandFilter,
  );

  const handleAddRule = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRuleBrand || !newRuleProc) return;
    upsertBrandProcessRule({
      brandId: newRuleBrand,
      processId: newRuleProc,
      operatingCalendar: newRuleCal,
      minDailyStaffing: Math.max(1, newRuleMin),
      dayOfWeekMinOverride: {},
      isActive: true,
    });
  };

  const handleAddHoliday = (e: React.FormEvent) => {
    e.preventDefault();
    if (!holDate || !holName.trim()) return;
    addPublicHoliday({
      date: holDate,
      name: holName.trim(),
      isNational: true,
      description: 'Configured operational public holiday',
    });
    setHolName('');
  };

  const handleAddOverride = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ovEmpId || !ovDate) return;
    addAvailabilityOverride({
      employeeId: ovEmpId,
      date: ovDate,
      status: ovStatus,
      reason: ovReason.trim() || 'Manager availability override',
    });
    setOvReason('');
  };

  return (
    <div className="space-y-6">
      {/* Section 1: Brand-Process Operating Rules */}
      <section className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
              <Sliders className="h-4 w-4 text-indigo-600" />
              Brand-Process Operating Calendars &amp; Minimum Staffing
            </h2>
            <p className="text-xs text-slate-500">
              A brand&apos;s operating calendar is independent of individual employee weekly offs.
              Configure rules per Brand + Process pair.
            </p>
          </div>
          <select
            value={brandFilter}
            onChange={(e) => setBrandFilter(e.target.value)}
            className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-700"
          >
            <option value="all">All Brands</option>
            {state.brands.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>

        {/* Add / Update Rule Inline Form */}
        <form
          onSubmit={handleAddRule}
          className="mb-4 flex flex-wrap items-end gap-2.5 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs"
        >
          <div>
            <label className="mb-1 block font-medium text-slate-600">Brand</label>
            <select
              value={newRuleBrand}
              onChange={(e) => setNewRuleBrand(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-2 py-1"
            >
              {state.brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block font-medium text-slate-600">Process</label>
            <select
              value={newRuleProc}
              onChange={(e) => setNewRuleProc(e.target.value)}
              className="rounded-md border border-slate-300 bg-white px-2 py-1"
            >
              {state.processes.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.code})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block font-medium text-slate-600">Operating Calendar</label>
            <select
              value={newRuleCal}
              onChange={(e) => setNewRuleCal(e.target.value as OperatingCalendarType)}
              className="rounded-md border border-slate-300 bg-white px-2 py-1"
            >
              <option value="365_DAYS">365-Day (Incl. Sun &amp; Holidays)</option>
              <option value="DAILY_EXCL_HOLIDAYS">7-Day (Excl. Holidays)</option>
              <option value="MON_SAT_EXCL_HOLIDAYS">Mon–Sat (Sun &amp; Holidays Off)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block font-medium text-slate-600">Min Staff</label>
            <input
              type="number"
              min={1}
              max={10}
              value={newRuleMin}
              onChange={(e) => setNewRuleMin(Number(e.target.value))}
              className="w-16 rounded-md border border-slate-300 bg-white px-2 py-1"
            />
          </div>
          <button
            type="submit"
            className="inline-flex items-center gap-1 rounded-md bg-indigo-600 px-3 py-1.5 font-medium text-white hover:bg-indigo-700"
          >
            <Plus className="h-3.5 w-3.5" /> Save Rule
          </button>
        </form>

        <div
          tabIndex={0}
          role="region"
          aria-label="Brand process working rules"
          className="table-wrapper max-h-96 rounded-lg border border-slate-200"
        >
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold uppercase text-slate-500">
              <tr>
                <th className="px-3 py-2.5">Brand</th>
                <th className="px-3 py-2.5">Process</th>
                <th className="px-3 py-2.5">Operating Calendar</th>
                <th className="px-3 py-2.5">Min Daily Staffing</th>
                <th className="px-3 py-2.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filteredRules.map((r) => {
                const brand = state.brands.find((b) => b.id === r.brandId);
                const proc = state.processes.find((p) => p.id === r.processId);
                return (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="px-3 py-2.5 font-medium text-slate-900">
                      {brand?.name ?? r.brandId}
                    </td>
                    <td className="px-3 py-2.5">
                      <span className="font-mono-code rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] font-semibold text-indigo-700">
                        {proc?.code}
                      </span>{' '}
                      <span className="text-slate-600">{proc?.name}</span>
                    </td>
                    <td className="px-3 py-2.5">
                      <select
                        value={r.operatingCalendar}
                        onChange={(e) =>
                          upsertBrandProcessRule({
                            ...r,
                            operatingCalendar: e.target.value as OperatingCalendarType,
                          })
                        }
                        className="rounded border border-slate-200 bg-white px-2 py-1 text-xs"
                      >
                        <option value="365_DAYS">365-Day (Incl. Sun &amp; Holidays)</option>
                        <option value="DAILY_EXCL_HOLIDAYS">7-Day (Excl. Holidays)</option>
                        <option value="MON_SAT_EXCL_HOLIDAYS">Mon–Sat (Sun &amp; Holidays Off)</option>
                      </select>
                      <span className="ml-2 hidden xl:inline-block">
                        <CalendarBadge calendar={r.operatingCalendar} />
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={r.minDailyStaffing}
                        onChange={(e) =>
                          upsertBrandProcessRule({
                            ...r,
                            minDailyStaffing: Math.max(1, Number(e.target.value)),
                          })
                        }
                        className="w-16 rounded border border-slate-200 px-2 py-1 text-xs"
                      />
                    </td>
                    <td className="px-3 py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => deleteBrandProcessRule(r.id)}
                        className="rounded p-1 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                        title="Delete rule"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section 2: Public Holidays & Employee Availability Overrides */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <Calendar className="h-4 w-4 text-violet-600" /> Public Holidays
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            365-day processes still operate on public holidays; 7-day excl. holidays and Mon–Sat
            processes automatically exclude these dates.
          </p>

          <form onSubmit={handleAddHoliday} className="mt-3 flex flex-wrap gap-2 text-xs">
            <input
              type="date"
              required
              value={holDate}
              onChange={(e) => setHolDate(e.target.value)}
              className="rounded-lg border border-slate-300 px-2.5 py-1.5"
            />
            <input
              type="text"
              required
              placeholder="Holiday name..."
              value={holName}
              onChange={(e) => setHolName(e.target.value)}
              className="flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5"
            />
            <button
              type="submit"
              className="rounded-lg bg-slate-900 px-3 py-1.5 font-medium text-white hover:bg-slate-800"
            >
              Add Holiday
            </button>
          </form>

          <div className="mt-4 divide-y divide-slate-100">
            {state.publicHolidays.map((h) => (
              <div key={h.id} className="flex items-center justify-between py-2 text-xs">
                <div>
                  <span className="font-mono-code font-semibold text-violet-700">{h.date}</span>{' '}
                  <span className="font-medium text-slate-900">{h.name}</span>
                  <div className="text-[11px] text-slate-500">{h.description}</div>
                </div>
                <button
                  type="button"
                  onClick={() => deletePublicHoliday(h.id)}
                  className="rounded p-1 text-slate-400 hover:text-rose-600"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-slate-900">
            Employee Date-Specific Availability Overrides
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            Configure holiday availability opt-ins, comp-off dates, or one-off unavailability.
          </p>

          <form onSubmit={handleAddOverride} className="mt-3 grid grid-cols-2 gap-2 text-xs">
            <select
              value={ovEmpId}
              onChange={(e) => setOvEmpId(e.target.value)}
              className="rounded-lg border border-slate-300 px-2 py-1.5"
            >
              {state.employees
                .filter((e) => e.employmentStatus !== 'inactive')
                .map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.fullName}
                  </option>
                ))}
            </select>
            <input
              type="date"
              required
              value={ovDate}
              onChange={(e) => setOvDate(e.target.value)}
              className="rounded-lg border border-slate-300 px-2 py-1.5"
            />
            <select
              value={ovStatus}
              onChange={(e) =>
                setOvStatus(e.target.value as 'unavailable' | 'available_override' | 'comp_off')
              }
              className="rounded-lg border border-slate-300 px-2 py-1.5"
            >
              <option value="available_override">Available Override (Holiday/Off)</option>
              <option value="unavailable">Mark Unavailable</option>
              <option value="comp_off">Comp-Off Day</option>
            </select>
            <div className="flex gap-1.5">
              <input
                type="text"
                placeholder="Reason..."
                value={ovReason}
                onChange={(e) => setOvReason(e.target.value)}
                className="min-w-0 flex-1 rounded-lg border border-slate-300 px-2 py-1.5"
              />
              <button
                type="submit"
                className="rounded-lg bg-indigo-600 px-3 py-1.5 font-medium text-white"
              >
                Add
              </button>
            </div>
          </form>

          <div className="mt-4 divide-y divide-slate-100">
            {state.availabilityOverrides.map((ov) => {
              const emp = state.employees.find((e) => e.id === ov.employeeId);
              return (
                <div key={ov.id} className="flex items-center justify-between py-2 text-xs">
                  <div>
                    <span className="font-medium text-slate-900">{emp?.fullName}</span>{' '}
                    <span className="font-mono-code text-slate-500">({ov.date})</span>
                    <div className="text-[11px] text-slate-500">
                      {ov.status.replace('_', ' ')} — {ov.reason}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => deleteAvailabilityOverride(ov.id)}
                    className="rounded p-1 text-slate-400 hover:text-rose-600"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
};
