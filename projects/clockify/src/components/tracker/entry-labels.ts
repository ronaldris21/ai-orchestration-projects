import { formatInTimeZone } from "date-fns-tz";
import { addDays, localDate, startOfLocalDay, startOfWeekDate, type WeekStart } from "@/lib/time";

const civil = (date: string, timeZone: string, pattern: string) => formatInTimeZone(startOfLocalDay(date, timeZone), timeZone, pattern);

export function dateRangeLabel(first: string, last: string, now: Date, timeZone: string): string {
  const year = last.slice(0, 4) === localDate(now, timeZone).slice(0, 4) ? "" : `, ${last.slice(0, 4)}`;
  return `${civil(first, timeZone, "MMM d")} – ${civil(last, timeZone, "MMM d")}${year}`;
}

export function weekLabel(weekStartDate: string, now: Date, timeZone: string, weekStartsOn: WeekStart): string {
  const thisWeek = startOfWeekDate(localDate(now, timeZone), weekStartsOn);
  if (weekStartDate === thisWeek) return "This week";
  if (weekStartDate === addDays(thisWeek, -7)) return "Last week";
  return dateRangeLabel(weekStartDate, addDays(weekStartDate, 6), now, timeZone);
}

export function timeRange(startedAt: Date, endedAt: Date, timeZone: string): { text: string; extraDays: number } {
  const days = (Date.parse(localDate(endedAt, timeZone)) - Date.parse(localDate(startedAt, timeZone))) / 86_400_000;
  return {
    text: `${formatInTimeZone(startedAt, timeZone, "h:mm a")} – ${formatInTimeZone(endedAt, timeZone, "h:mm a")}`,
    extraDays: Math.round(days),
  };
}
