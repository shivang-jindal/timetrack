const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/;

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function localDate(year: number, month: number, day: number, hour = 0, minute = 0, second = 0, input = ''): Date {
  const date = new Date(year, month - 1, day, hour, minute, second, 0);
  const valid =
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day &&
    date.getHours() === hour &&
    date.getMinutes() === minute &&
    date.getSeconds() === second;
  if (!valid) throw new Error(`Invalid date "${input}".`);
  return date;
}

/**
 * Parses a user supplied date. Accepts ISO timestamps with an offset,
 * `YYYY-MM-DD`, `YYYY-MM-DD HH:mm[:ss]` (local time), `now`, `today`
 * and `yesterday`.
 */
export function parseDateInput(input: string, now: Date = new Date()): Date {
  const value = input.trim();
  if (value === '') throw new Error('Expected a date, got an empty value.');
  if (value === 'now') return new Date(now.getTime());
  if (value === 'today') return startOfDay(now);
  if (value === 'yesterday') return addDays(startOfDay(now), -1);

  const dateOnly = DATE_ONLY.exec(value);
  if (dateOnly) {
    return localDate(Number(dateOnly[1]), Number(dateOnly[2]), Number(dateOnly[3]), 0, 0, 0, input);
  }
  const dateTime = DATE_TIME.exec(value);
  if (dateTime) {
    return localDate(
      Number(dateTime[1]),
      Number(dateTime[2]),
      Number(dateTime[3]),
      Number(dateTime[4]),
      Number(dateTime[5]),
      Number(dateTime[6] ?? 0),
      input,
    );
  }
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid date "${input}". Use ISO (2026-12-19T09:30:00Z), "2026-12-19 09:30", or 2026-12-19.`);
  }
  return parsed;
}

export function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

export function addDays(date: Date, days: number): Date {
  return new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate() + days,
    date.getHours(),
    date.getMinutes(),
    date.getSeconds(),
    date.getMilliseconds(),
  );
}

/** Monday-based week start, local midnight. */
export function startOfWeek(date: Date): Date {
  const day = startOfDay(date);
  const offset = (day.getDay() + 6) % 7;
  return addDays(day, -offset);
}

export function startOfMonth(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), 1);
}

export function addMonths(date: Date, months: number): Date {
  return new Date(date.getFullYear(), date.getMonth() + months, 1);
}

/** Local calendar day as `YYYY-MM-DD`. */
export function dayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function formatTime(date: Date): string {
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function formatDateTime(date: Date): string {
  return `${dayKey(date)} ${formatTime(date)}`;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/** Turns `YYYY-MM-DD` into `Mon 2026-12-15`. */
export function formatDayLabel(key: string): string {
  const [year, month, day] = key.split('-').map(Number);
  if (year === undefined || month === undefined || day === undefined) return key;
  const date = new Date(year, month - 1, day);
  return `${WEEKDAYS[date.getDay()]} ${key}`;
}
