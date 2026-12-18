import React from 'react';
import type {
  ConflictSeverity,
  DayAssignmentStatus,
  OperatingCalendarType,
} from '../../types/roster';

export const DayStatusBadge: React.FC<{ status: DayAssignmentStatus; compact?: boolean }> = ({
  status,
  compact = false,
}) => {
  const styles: Record<DayAssignmentStatus, { bg: string; text: string; label: string; short: string }> = {
    working: {
      bg: 'bg-emerald-50 border-emerald-200',
      text: 'text-emerald-700',
      label: 'Working',
      short: 'W',
    },
    weekly_off: {
      bg: 'bg-slate-100 border-slate-200',
      text: 'text-slate-600',
      label: 'Weekly Off',
      short: 'WO',
    },
    leave: {
      bg: 'bg-amber-50 border-amber-200',
      text: 'text-amber-700',
      label: 'Leave',
      short: 'LV',
    },
    comp_off: {
      bg: 'bg-orange-50 border-orange-200',
      text: 'text-orange-700',
      label: 'Comp-Off',
      short: 'CO',
    },
    public_holiday: {
      bg: 'bg-violet-50 border-violet-200',
      text: 'text-violet-700',
      label: 'Public Holiday',
      short: 'PH',
    },
    unassigned: {
      bg: 'bg-rose-50 border-rose-200',
      text: 'text-rose-700',
      label: 'Unassigned',
      short: 'UA',
    },
  };

  const cfg = styles[status];
  return (
    <span
      className={`inline-flex items-center rounded border px-1.5 py-0.5 text-[11px] font-medium ${cfg.bg} ${cfg.text}`}
    >
      {compact ? cfg.short : cfg.label}
    </span>
  );
};

export const SeverityBadge: React.FC<{ severity: ConflictSeverity }> = ({ severity }) => {
  const styles: Record<ConflictSeverity, string> = {
    critical: 'bg-rose-50 text-rose-700 border-rose-200',
    high: 'bg-orange-50 text-orange-700 border-orange-200',
    medium: 'bg-amber-50 text-amber-700 border-amber-200',
    low: 'bg-slate-100 text-slate-600 border-slate-200',
  };
  return (
    <span
      className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${styles[severity]}`}
    >
      {severity}
    </span>
  );
};

export const CalendarBadge: React.FC<{ calendar: OperatingCalendarType }> = ({ calendar }) => {
  const map: Record<OperatingCalendarType, { label: string; cls: string }> = {
    '365_DAYS': {
      label: '365-Day (Incl. Sun & Holidays)',
      cls: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    },
    DAILY_EXCL_HOLIDAYS: {
      label: '7-Day (Excl. Holidays)',
      cls: 'bg-sky-50 text-sky-700 border-sky-200',
    },
    MON_SAT_EXCL_HOLIDAYS: {
      label: 'Mon–Sat (Sun & Holidays Off)',
      cls: 'bg-slate-100 text-slate-700 border-slate-200',
    },
  };
  const cfg = map[calendar];
  return (
    <span className={`inline-flex items-center rounded border px-2 py-0.5 text-xs font-medium ${cfg.cls}`}>
      {cfg.label}
    </span>
  );
};

export const RosterStatusBadge: React.FC<{
  status: 'draft' | 'validated' | 'published';
  criticalHighCount: number;
  mediumCount?: number;
}> = ({ status, criticalHighCount, mediumCount = 0 }) => {
  const hasBlocking = criticalHighCount > 0;
  if (status === 'draft') {
    return (
      <span className="inline-flex items-center rounded-full border border-slate-300 bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-700">
        Draft — Validation Pending
      </span>
    );
  }
  if (status === 'published') {
    return hasBlocking ? (
      <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
        Published ({criticalHighCount} Open Critical/High)
      </span>
    ) : (
      <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
        Published — Conflict-Free
      </span>
    );
  }
  if (hasBlocking) {
    return (
      <span className="inline-flex items-center rounded-full border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700">
        Validated — {criticalHighCount} Critical/High Conflicts
      </span>
    );
  }
  if (mediumCount > 0) {
    return (
      <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-800">
        Validated — {mediumCount} Medium Warning(s)
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700">
      Conflict-Free (Validated)
    </span>
  );
};
