import { formatInTimeZone } from "date-fns-tz";
import { addDays, formatDuration, localDate, startOfLocalDay, startOfWeekDate, type WeekStart } from "@/lib/time";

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

const DAY_MS = 86_400_000;

/** "Thu, Mar 12" in `timeZone`, with the year when it isn't the current one. */
export function entryDate(instant: Date, now: Date, timeZone: string): string {
  const year = (at: Date) => localDate(at, timeZone).slice(0, 4);
  return formatInTimeZone(instant, timeZone, year(instant) === year(now) ? "EEE, MMM d" : "EEE, MMM d, yyyy");
}

function addedDay(startAt: Date, now: Date, timeZone: string): string {
  const day = localDate(startAt, timeZone);
  const today = localDate(now, timeZone);
  const daysAgo = Math.round((Date.parse(today) - Date.parse(day)) / DAY_MS);
  if (daysAgo === 0) return "today";
  if (daysAgo === 1) return "yesterday";
  if (daysAgo >= 2 && daysAgo <= 6) return formatInTimeZone(startAt, timeZone, "EEEE");
  return entryDate(startAt, now, timeZone);
}

/** The toast after a manual add: how much was added and the day it landed on, so an entry on another day isn't a mystery. */
export function addedMessage(seconds: number, startAt: Date, now: Date, timeZone: string): string {
  return `Added ${formatDuration(seconds)} to ${addedDay(startAt, now, timeZone)}.`;
}
