export interface WorkingCalendar {
  weeklyOffDays: number[];
  holidays: Set<string>;
}

const DHAKA_OFFSET = "+06:00";

export function dhakaDateKey(value: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(value);
}

function dhakaMidnight(key: string): Date {
  return new Date(`${key}T00:00:00${DHAKA_OFFSET}`);
}

function addCalendarDay(key: string): string {
  const date = dhakaMidnight(key);
  date.setUTCDate(date.getUTCDate() + 1);
  return dhakaDateKey(date);
}

function weekday(key: string): number {
  return new Date(`${key}T00:00:00Z`).getUTCDay();
}

export function addWorkingDays(
  start: Date,
  n: number,
  calendar: WorkingCalendar,
): Date {
  const count = Math.max(0, Math.trunc(n));
  let key = dhakaDateKey(start);
  let added = 0;
  while (added < count) {
    key = addCalendarDay(key);
    if (calendar.weeklyOffDays.includes(weekday(key))) continue;
    if (calendar.holidays.has(key)) continue;
    added += 1;
  }
  return new Date(`${key}T23:59:59.999${DHAKA_OFFSET}`);
}

export function parseWeeklyOffDays(value: string): number[] {
  return [...new Set(value.split(",").map((item) => Number(item.trim())))]
    .filter((item) => Number.isInteger(item) && item >= 0 && item <= 6)
    .sort((a, b) => a - b);
}
