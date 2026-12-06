// Labels for the entry list (CLK-8). Pure, in the user's time zone. Day labels come from @/lib/time's dayLabel.
import { formatInTimeZone } from "date-fns-tz";
import { addDays, localDate, startOfLocalDay, startOfWeekDate, type WeekStart } from "@/lib/time";

const civil = (date: string, timeZone: string, pattern: string) => formatInTimeZone(startOfLocalDay(date, timeZone), timeZone, pattern);

/** "Nov 24 – Nov 30" for two civil dates (both included), with the year when `last` falls in another year than now. */
export function dateRangeLabel(first: string, last: string, now: Date, timeZone: string): string {
  const year = last.slice(0, 4) === localDate(now, timeZone).slice(0, 4) ? "" : `, ${last.slice(0, 4)}`;
  return `${civil(first, timeZone, "MMM d")} – ${civil(last, timeZone, "MMM d")}${year}`;
}

/** "This week", "Last week", else the week's date range. */
export function weekLabel(weekStartDate: string, now: Date, timeZone: string, weekStartsOn: WeekStart): string {
  const thisWeek = startOfWeekDate(localDate(now, timeZone), weekStartsOn);
  if (weekStartDate === thisWeek) return "This week";
  if (weekStartDate === addDays(thisWeek, -7)) return "Last week";
  return dateRangeLabel(weekStartDate, addDays(weekStartDate, 6), now, timeZone);
}

/** "9:00 AM – 10:30 AM", and how many local days later the entry ends (0 when on the same day). */
export function timeRange(startedAt: Date, endedAt: Date, timeZone: string): { text: string; extraDays: number } {
  const days = (Date.parse(localDate(endedAt, timeZone)) - Date.parse(localDate(startedAt, timeZone))) / 86_400_000;
  return {
    text: `${formatInTimeZone(startedAt, timeZone, "h:mm a")} – ${formatInTimeZone(endedAt, timeZone, "h:mm a")}`,
    extraDays: Math.round(days),
  };
}
