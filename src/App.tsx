import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { RosterProvider, useRoster } from './context/RosterContext';
import { AppLayout } from './components/layout/AppLayout';
import { LoginView } from './components/auth/LoginView';

const DashboardPage = lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })),
);
const RosterPage = lazy(() =>
  import('./pages/RosterPage').then((m) => ({ default: m.RosterPage })),
);
const EmployeesPage = lazy(() =>
  import('./pages/EmployeesPage').then((m) => ({ default: m.EmployeesPage })),
);
const BrandsPage = lazy(() =>
  import('./pages/BrandsPage').then((m) => ({ default: m.BrandsPage })),
);
const ProcessesPage = lazy(() =>
  import('./pages/ProcessesPage').then((m) => ({ default: m.ProcessesPage })),
);
const PodsPage = lazy(() => import('./pages/PodsPage').then((m) => ({ default: m.PodsPage })));
const LeavesPage = lazy(() =>
  import('./pages/LeavesPage').then((m) => ({ default: m.LeavesPage })),
);
const WorkingRulesPage = lazy(() =>
  import('./pages/WorkingRulesPage').then((m) => ({ default: m.WorkingRulesPage })),
);
const ConflictsPage = lazy(() =>
  import('./pages/ConflictsPage').then((m) => ({ default: m.ConflictsPage })),
);
const ReportsPage = lazy(() =>
  import('./pages/ReportsPage').then((m) => ({ default: m.ReportsPage })),
);
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);

const RouteFallback: React.FC = () => (
  <div className="flex min-h-[40vh] items-center justify-center text-xs text-slate-500">
    Loading module...
  </div>
);

const AppRoutes: React.FC = () => {
  const { loading, authRequired, apiError, clearApiError } = useRoster();

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500">
        Initializing DataStraw Smart Roster Engine...
      </div>
    );
  }

  if (authRequired) {
    return <LoginView />;
  }

  return (
    <AppLayout>
      {apiError && (
        <div
          role="alert"
          className="mb-4 flex items-center justify-between rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800"
        >
          <span>{apiError}</span>
          <button
            type="button"
            onClick={clearApiError}
            className="ml-4 font-semibold text-rose-700 hover:text-rose-900"
          >
            Dismiss
          </button>
        </div>
      )}
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/roster" element={<RosterPage />} />
          <Route path="/employees" element={<EmployeesPage />} />
          <Route path="/brands" element={<BrandsPage />} />
          <Route path="/processes" element={<ProcessesPage />} />
          <Route path="/pods" element={<PodsPage />} />
          <Route path="/leaves" element={<LeavesPage />} />
          <Route path="/rules" element={<WorkingRulesPage />} />
          <Route path="/conflicts" element={<ConflictsPage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Routes>
      </Suspense>
    </AppLayout>
  );
};

export function App() {
  return (
    <BrowserRouter>
      <RosterProvider>
        <AppRoutes />
      </RosterProvider>
    </BrowserRouter>
  );
}

export default App;
