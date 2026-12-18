import type { BrandProcessRule, OperatingCalendarType, PublicHoliday } from '../types/roster';

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const WEEKDAY_LONG = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export function pad2(n: number): string {
  return n < 10 ? `0${n}` : `${n}`;
}

export function formatDateISO(year: number, month: number, day: number): string {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

export function getDaysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function getMonthDates(year: number, month: number): string[] {
  const count = getDaysInMonth(year, month);
  const dates: string[] = [];
  for (let d = 1; d <= count; d++) {
    dates.push(formatDateISO(year, month, d));
  }
  return dates;
}

export function parseDateParts(dateStr: string): { year: number; month: number; day: number } {
  const [y, m, d] = dateStr.split('-').map(Number);
  return { year: y, month: m, day: d };
}

/**
 * Timezone-safe day-of-week (0 = Sunday .. 6 = Saturday)
 */
export function getDayOfWeek(dateStr: string): number {
  const { year, month, day } = parseDateParts(dateStr);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

export function getWeekdayShort(dayOfWeek: number): string {
  return WEEKDAY_SHORT[dayOfWeek] ?? '';
}

export function getWeekdayLong(dayOfWeek: number | null): string {
  if (dayOfWeek === null || dayOfWeek < 0 || dayOfWeek > 6) return 'Flexible';
  return WEEKDAY_LONG[dayOfWeek];
}

export function isDateInRange(dateStr: string, startStr: string, endStr: string): boolean {
  return dateStr >= startStr && dateStr <= endStr;
}

export function getMonthLabel(year: number, month: number): string {
  const dt = new Date(Date.UTC(year, month - 1, 1));
  return dt.toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

/**
 * Groups dates of a month into calendar weeks (Mon-Sun or 7-day blocks starting day 1).
 * Using 7-day blocks (1-7, 8-14, 15-21, 22-28, 29-31) ensures every full week gets 1 fair weekly off.
 */
export function getWeekBucket(dateStr: string): number {
  const { day } = parseDateParts(dateStr);
  return Math.floor((day - 1) / 7);
}

export function isCalendarOperatingOnDate(
  calendar: OperatingCalendarType,
  dateStr: string,
  holidayDates: Set<string>,
): boolean {
  const dow = getDayOfWeek(dateStr);
  const isHoliday = holidayDates.has(dateStr);

  switch (calendar) {
    case '365_DAYS':
      return true;
    case 'DAILY_EXCL_HOLIDAYS':
      return !isHoliday;
    case 'MON_SAT_EXCL_HOLIDAYS':
      return dow !== 0 && !isHoliday;
    default:
      return true;
  }
}

export function isBrandProcessOperating(
  rule: BrandProcessRule,
  dateStr: string,
  holidayDates: Set<string>,
): boolean {
  if (!rule.isActive) return false;
  return isCalendarOperatingOnDate(rule.operatingCalendar, dateStr, holidayDates);
}

export function getRequiredStaffing(rule: BrandProcessRule, dateStr: string): number {
  const dow = getDayOfWeek(dateStr);
  const override = rule.dayOfWeekMinOverride?.[dow];
  if (typeof override === 'number' && override >= 0) {
    return override;
  }
  return Math.max(1, rule.minDailyStaffing);
}

export function buildHolidayMap(holidays: PublicHoliday[]): Map<string, PublicHoliday> {
  const map = new Map<string, PublicHoliday>();
  for (const h of holidays) {
    map.set(h.date, h);
  }
  return map;
}
