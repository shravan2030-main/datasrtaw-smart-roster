import React, { useState } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  BarChart3,
  Bell,
  Briefcase,
  Building2,
  CalendarDays,
  CalendarOff,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Database,
  LayoutDashboard,
  LogOut,
  Menu,
  Play,
  Settings,
  Sliders,
  UserCheck,
  Users,
} from 'lucide-react';
import { useRoster } from '../../context/RosterContext';
import { getMonthLabel } from '../../engine';

interface NavItem {
  to: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
}

const MONTH_OPTIONS = [
  { month: 11, year: 2026, label: 'November 2026' },
  { month: 12, year: 2026, label: 'December 2026' },
  { month: 1, year: 2027, label: 'January 2027' },
  { month: 2, year: 2027, label: 'February 2027' },
];

const PAGE_TITLES: Record<string, { title: string; subtitle: string }> = {
  '/': {
    title: 'Operational Overview',
    subtitle: 'Real-time workforce coverage, pod distribution, and scheduling health',
  },
  '/roster': {
    title: 'Roster Management',
    subtitle: 'Generate, validate, inspect, and manually adjust monthly schedules',
  },
  '/employees': {
    title: 'Employees',
    subtitle: 'Workforce directory, brand/process allocations, and individual availability',
  },
  '/brands': {
    title: 'D2C Brands',
    subtitle: 'Client accounts, single vs. multi-resource ownership, and process assignments',
  },
  '/processes': {
    title: 'Operational Processes',
    subtitle: 'Configurable CS, ACC, Retention, and NDR workflows and staffing baselines',
  },
  '/pods': {
    title: 'Pods & Teams',
    subtitle: 'Pod leads, team structure, and pod-level staffing capacity',
  },
  '/leaves': {
    title: 'Leave Management',
    subtitle: 'Approve or reject leave & comp-off requests with live roster impact revalidation',
  },
  '/rules': {
    title: 'Working Rules & Calendars',
    subtitle: 'Brand-process operating calendars, public holidays, and availability overrides',
  },
  '/conflicts': {
    title: 'Conflicts & Alerts',
    subtitle: 'Constraint violations, coverage gaps, root-cause diagnostics, and backup relief',
  },
  '/reports': {
    title: 'Reports & Analytics',
    subtitle: 'Staffing utilization, weekly-off fairness, brand coverage, and CSV exports',
  },
  '/settings': {
    title: 'Settings & Database',
    subtitle: 'Scheduling engine parameters, persistence adapter status, and schema setup',
  },
};

export const AppLayout: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  const {
    state,
    persistenceMode,
    currentUser,
    logoutFromApi,
    selectedMonth,
    selectedYear,
    setSelectedPeriod,
    activeConflicts,
    generateRoster,
    selectedScope,
    selectedPodId,
  } = useRoster();

  const location = useLocation();
  const navigate = useNavigate();

  const openCriticalHighCount = activeConflicts.filter(
    (c) => c.status === 'open' && (c.severity === 'critical' || c.severity === 'high'),
  ).length;
  const pendingLeavesCount = state.leaves.filter((l) => l.status === 'pending').length;

  const navItems: NavItem[] = [
    { to: '/', label: 'Overview', icon: LayoutDashboard },
    { to: '/roster', label: 'Roster Management', icon: CalendarDays },
    { to: '/employees', label: 'Employees', icon: Users },
    { to: '/brands', label: 'Brands', icon: Building2 },
    { to: '/processes', label: 'Processes', icon: Cpu },
    { to: '/pods', label: 'Pods & Teams', icon: Briefcase },
    {
      to: '/leaves',
      label: 'Leave Management',
      icon: CalendarOff,
      badge: pendingLeavesCount > 0 ? pendingLeavesCount : undefined,
    },
    { to: '/rules', label: 'Working Rules', icon: Sliders },
    {
      to: '/conflicts',
      label: 'Conflicts & Alerts',
      icon: AlertTriangle,
      badge: openCriticalHighCount > 0 ? openCriticalHighCount : undefined,
    },
    { to: '/reports', label: 'Reports & Analytics', icon: BarChart3 },
    { to: '/settings', label: 'Settings', icon: Settings },
  ];

  const pageMeta = PAGE_TITLES[location.pathname] ?? {
    title: 'DataStraw Roster',
    subtitle: 'Smart Workforce Management',
  };

  const handleQuickGenerate = () => {
    generateRoster(selectedMonth, selectedYear, selectedScope, selectedPodId);
    navigate('/roster');
  };

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900">
      {/* Mobile backdrop */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/50 lg:hidden"
          onClick={() => setMobileOpen(false)}
        />
      )}

      {/* Left Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex flex-col border-r border-slate-800 bg-slate-950 text-slate-300 transition-all duration-200 lg:static ${
          collapsed ? 'w-16' : 'w-64'
        } ${mobileOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'}`}
      >
        <div className="flex h-14 items-center justify-between border-b border-slate-800 px-3">
          {!collapsed && (
            <div className="flex items-center gap-2.5 px-1">
              <div className="flex h-7 w-7 items-center justify-center rounded-md bg-indigo-600 text-xs font-bold text-white">
                DS
              </div>
              <div className="leading-tight">
                <span className="block text-sm font-semibold tracking-tight text-white">
                  DataStraw
                </span>
                <span className="block text-[10px] font-medium uppercase tracking-wider text-slate-400">
                  Smart Roster
                </span>
              </div>
            </div>
          )}
          {collapsed && (
            <div className="mx-auto flex h-7 w-7 items-center justify-center rounded-md bg-indigo-600 text-xs font-bold text-white">
              DS
            </div>
          )}
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white lg:inline-flex"
          >
            {collapsed ? <ChevronRight className="h-4 w-4" /> : <ChevronLeft className="h-4 w-4" />}
          </button>
        </div>

        <nav className="flex-1 space-y-0.5 overflow-y-auto px-2 py-3" aria-label="Primary Navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === '/'}
                onClick={() => setMobileOpen(false)}
                title={collapsed ? item.label : undefined}
                className={({ isActive }) =>
                  `group flex items-center justify-between rounded-lg px-2.5 py-2 text-[13px] font-medium transition-colors ${
                    isActive
                      ? 'bg-indigo-600/20 text-white ring-1 ring-inset ring-indigo-500/30'
                      : 'text-slate-400 hover:bg-slate-900 hover:text-slate-100'
                  }`
                }
              >
                <div className="flex items-center gap-2.5 truncate">
                  <Icon className="h-4 w-4 shrink-0" />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </div>
                {!collapsed && item.badge !== undefined && (
                  <span
                    className={`ml-2 rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${
                      item.to === '/conflicts'
                        ? 'bg-rose-500/20 text-rose-300'
                        : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </NavLink>
            );
          })}
        </nav>

        {!collapsed && (
          <div className="border-t border-slate-800 p-3">
            <div className="rounded-lg bg-slate-900 px-3 py-2 text-[11px] text-slate-400">
              <div className="flex items-center justify-between font-medium text-slate-200">
                <span>Active Period</span>
                <span className="text-indigo-400">
                  {getMonthLabel(selectedYear, selectedMonth).split(' ')[0].slice(0, 3)} {selectedYear}
                </span>
              </div>
              <div className="mt-1 text-[10px] text-slate-500">
                {state.employees.filter((e) => e.employmentStatus !== 'inactive').length} active staff •{' '}
                {state.brands.filter((b) => b.isActive).length} brands
              </div>
            </div>
          </div>
        )}
      </aside>

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Bar */}
        <header className="sticky top-0 z-20 flex h-14 items-center justify-between border-b border-slate-200 bg-white px-4 lg:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open menu"
              className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 lg:hidden"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold text-slate-900 sm:text-base">
                {pageMeta.title}
              </h1>
              <p className="hidden truncate text-xs text-slate-500 sm:block">{pageMeta.subtitle}</p>
            </div>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {/* Persistence / Demo Mode Indicator */}
            <NavLink
              to="/settings"
              title={
                persistenceMode === 'api'
                  ? 'Connected to Express + PostgreSQL REST API'
                  : persistenceMode === 'supabase'
                    ? 'Connected to Supabase PostgreSQL'
                    : 'Running in persistent localStorage demo mode'
              }
              className={`hidden items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium md:inline-flex ${
                persistenceMode === 'api' || persistenceMode === 'supabase'
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-slate-200 bg-slate-50 text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Database className="h-3 w-3" />
              {persistenceMode === 'api'
                ? 'API Server'
                : persistenceMode === 'supabase'
                  ? 'Supabase'
                  : 'Demo Mode'}
            </NavLink>

            {/* Month Selector */}
            <label className="sr-only" htmlFor="topbar-month-select">
              Select roster month
            </label>
            <select
              id="topbar-month-select"
              value={`${selectedYear}-${selectedMonth}`}
              onChange={(e) => {
                const [y, m] = e.target.value.split('-').map(Number);
                setSelectedPeriod(m, y);
              }}
              className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-slate-300 focus:border-indigo-500 focus:outline-none"
            >
              {MONTH_OPTIONS.map((opt) => (
                <option key={`${opt.year}-${opt.month}`} value={`${opt.year}-${opt.month}`}>
                  {opt.label}
                </option>
              ))}
            </select>

            {/* Quick Action: Generate Roster */}
            <button
              type="button"
              onClick={handleQuickGenerate}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-indigo-700"
            >
              <Play className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Generate Roster</span>
            </button>

            {/* Notifications */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((o) => !o)}
                aria-label="Notifications"
                className="relative rounded-lg border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"
              >
                <Bell className="h-4 w-4" />
                {(openCriticalHighCount > 0 || pendingLeavesCount > 0) && (
                  <span className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-rose-600 text-[10px] font-bold text-white">
                    {openCriticalHighCount + pendingLeavesCount > 9
                      ? '9+'
                      : openCriticalHighCount + pendingLeavesCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 rounded-xl border border-slate-200 bg-white p-3 shadow-lg z-50">
                  <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                    <span className="text-xs font-semibold text-slate-900">
                      Operational Alerts &amp; Activity
                    </span>
                    <button
                      type="button"
                      onClick={() => setNotifOpen(false)}
                      className="text-[11px] text-slate-500 hover:text-slate-700"
                    >
                      Close
                    </button>
                  </div>
                  <div className="mt-2 max-h-72 space-y-2 overflow-y-auto">
                    {pendingLeavesCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setNotifOpen(false);
                          navigate('/leaves');
                        }}
                        className="w-full rounded-lg border border-amber-200 bg-amber-50 p-2 text-left text-xs hover:bg-amber-100/70"
                      >
                        <div className="font-semibold text-amber-900">
                          {pendingLeavesCount} Pending Leave Request(s)
                        </div>
                        <div className="text-[11px] text-amber-700">
                          Review &amp; approve to revalidate roster impact.
                        </div>
                      </button>
                    )}
                    {openCriticalHighCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setNotifOpen(false);
                          navigate('/conflicts');
                        }}
                        className="w-full rounded-lg border border-rose-200 bg-rose-50 p-2 text-left text-xs hover:bg-rose-100/70"
                      >
                        <div className="font-semibold text-rose-900">
                          {openCriticalHighCount} Unresolved Critical/High Conflicts
                        </div>
                        <div className="text-[11px] text-rose-700">
                          Click to inspect root causes and assign backup coverage.
                        </div>
                      </button>
                    )}
                    {state.changeLogs.slice(0, 4).map((log) => (
                      <div key={log.id} className="rounded-lg border border-slate-100 bg-slate-50 p-2">
                        <div className="text-[11px] font-medium text-slate-800">{log.action}</div>
                        <div className="mt-0.5 text-[11px] text-slate-500 line-clamp-2">
                          {log.details}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* User Profile */}
            <div className="hidden items-center gap-2 border-l border-slate-200 pl-3 md:flex">
              <div className="flex h-7 w-7 items-center justify-center rounded-full bg-slate-900 text-xs font-medium text-white">
                <UserCheck className="h-3.5 w-3.5" />
              </div>
              <div className="leading-tight">
                <div className="text-xs font-medium text-slate-800">
                  {currentUser ? currentUser.fullName : state.settings.managerName}
                </div>
                <div className="text-[10px] text-slate-500">
                  {currentUser
                    ? currentUser.role === 'ops_manager'
                      ? 'Ops Manager'
                      : currentUser.role === 'pod_lead'
                        ? 'Pod Lead'
                        : 'Viewer'
                    : 'Ops Admin'}
                </div>
              </div>
              {persistenceMode === 'api' && currentUser && (
                <button
                  type="button"
                  onClick={() => void logoutFromApi()}
                  title="Sign out"
                  aria-label="Sign out"
                  className="ml-1 rounded-lg border border-slate-200 p-1 text-slate-500 hover:bg-slate-50 hover:text-slate-800"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>
        </header>

        {/* Page Body */}
        <main className="flex-1 p-4 lg:p-6">{children}</main>
      </div>
    </div>
  );
};
