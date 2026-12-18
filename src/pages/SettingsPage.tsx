import React, { useEffect, useState } from 'react';
import { Database, Download, RotateCcw, Save } from 'lucide-react';
import { useRoster } from '../context/RosterContext';

export const SettingsPage: React.FC = () => {
  const { state, persistenceMode, updateSettings, resetDemoData } = useRoster();

  const [companyName, setCompanyName] = useState(state.settings.companyName);
  const [managerName, setManagerName] = useState(state.settings.managerName);
  const [managerEmail, setManagerEmail] = useState(state.settings.managerEmail);
  const [maxConsec, setMaxConsec] = useState(state.settings.maxConsecutiveWorkDays);
  const [prioritizeOff, setPrioritizeOff] = useState(state.settings.prioritizePreferredWeeklyOff);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setCompanyName(state.settings.companyName);
    setManagerName(state.settings.managerName);
    setManagerEmail(state.settings.managerEmail);
    setMaxConsec(state.settings.maxConsecutiveWorkDays);
    setPrioritizeOff(state.settings.prioritizePreferredWeeklyOff);
  }, [state.settings]);

  const handleExportSnapshot = () => {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `datastraw-roster-snapshot-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await updateSettings({
      companyName,
      managerName,
      managerEmail,
      maxConsecutiveWorkDays: Math.max(4, Math.min(14, maxConsec)),
      prioritizePreferredWeeklyOff: prioritizeOff,
    });
    if (ok) {
      setSavedNotice(true);
      setTimeout(() => setSavedNotice(false), 2500);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      {/* Persistence Mode Banner */}
      <div className="rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-indigo-50 text-indigo-700">
              <Database className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Database &amp; Persistence Adapter
              </h2>
              <p className="mt-0.5 text-xs text-slate-600">
                Current Mode:{' '}
                <span className="font-semibold text-indigo-700">
                  {persistenceMode === 'api'
                    ? 'Express + PostgreSQL REST API Connected'
                    : persistenceMode === 'supabase'
                      ? 'Supabase PostgreSQL Connected'
                      : 'Local Persistent Demo Adapter (localStorage)'}
                </span>
              </p>
              <p className="mt-1 text-[11px] text-slate-500">
                Set <code className="font-mono-code">VITE_API_BASE_URL</code> (for the Express +
                RDS PostgreSQL backend) or Supabase env vars, and apply{' '}
                <code className="font-mono-code">supabase/migrations/001_initial_schema.sql</code>{' '}
                + <code className="font-mono-code">002_backend_auth_and_versioning.sql</code>.
              </p>
            </div>
          </div>

          <div className="flex shrink-0 flex-col gap-2 sm:flex-row">
            <button
              type="button"
              onClick={handleExportSnapshot}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <Download className="h-3.5 w-3.5" /> Export JSON Snapshot
            </button>
            <button
              type="button"
              onClick={() => void resetDemoData()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-100"
            >
              <RotateCcw className="h-3.5 w-3.5" />{' '}
              {persistenceMode === 'api' ? 'Sync from API' : 'Reset Sample Dataset'}
            </button>
          </div>
        </div>
      </div>

      {/* Scheduling Engine Configuration */}
      <form onSubmit={handleSave} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 text-xs">
        <h2 className="text-sm font-semibold text-slate-900">
          Operations &amp; Scheduling Engine Settings
        </h2>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block font-medium text-slate-700">Company Name</label>
            <input
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-slate-700">
              Max Consecutive Workdays Before Warning
            </label>
            <input
              type="number"
              min={4}
              max={14}
              value={maxConsec}
              onChange={(e) => setMaxConsec(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-slate-700">Operations Manager Name</label>
            <input
              value={managerName}
              onChange={(e) => setManagerName(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
            />
          </div>
          <div>
            <label className="mb-1 block font-medium text-slate-700">Manager Email</label>
            <input
              type="email"
              value={managerEmail}
              onChange={(e) => setManagerEmail(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-1.5"
            />
          </div>
        </div>

        <label className="flex items-center gap-2 font-medium text-slate-700">
          <input
            type="checkbox"
            checked={prioritizeOff}
            onChange={(e) => setPrioritizeOff(e.target.checked)}
          />
          Honor employee preferred weekly off when mandatory coverage permits
        </label>

        <div className="flex items-center justify-between border-t border-slate-100 pt-3">
          {savedNotice ? (
            <span className="font-medium text-emerald-700">Settings saved.</span>
          ) : (
            <span className="text-slate-400">Changes persist across reloads.</span>
          )}
          <button
            type="submit"
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-4 py-1.5 font-medium text-white hover:bg-indigo-700"
          >
            <Save className="h-3.5 w-3.5" /> Save Settings
          </button>
        </div>
      </form>
    </div>
  );
};
