export type DbRow = Record<string, unknown>;

const pad2 = (n: number): string => (n < 10 ? `0${n}` : `${n}`);

export function toIsoDate(val: unknown): string {
  if (typeof val === 'string') {
    return val.length >= 10 ? val.slice(0, 10) : val;
  }
  if (val instanceof Date) {
    // If a driver produced local midnight (e.g. default node-pg DATE parser in non-UTC),
    // preserve local calendar parts; otherwise extract UTC calendar parts.
    const isLocalMidnight =
      val.getHours() === 0 &&
      val.getMinutes() === 0 &&
      val.getSeconds() === 0 &&
      val.getMilliseconds() === 0;
    if (isLocalMidnight) {
      return `${val.getFullYear()}-${pad2(val.getMonth() + 1)}-${pad2(val.getDate())}`;
    }
    return `${val.getUTCFullYear()}-${pad2(val.getUTCMonth() + 1)}-${pad2(val.getUTCDate())}`;
  }
  const s = String(val ?? '');
  return s.length >= 10 ? s.slice(0, 10) : s;
}

export function toIsoTimestamp(val: unknown): string {
  if (val instanceof Date) {
    return val.toISOString();
  }
  return String(val ?? '');
}

export function toNullableIsoTimestamp(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  return toIsoTimestamp(val);
}
