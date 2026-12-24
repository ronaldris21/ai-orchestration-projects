import type { Formatter } from "@/lib/format";
import { localDate } from "@/lib/time";

const DAY_MS = 86_400_000;

/** The day of an entry, e.g. "Thu, Mar 12", in the user's date format, with the year when it isn't the current one. */
export function entryDate(instant: Date, now: Date, fmt: Formatter): string {
  const day = localDate(instant, fmt.timeZone);
  return fmt.date(day, { weekday: true, year: day.slice(0, 4) !== localDate(now, fmt.timeZone).slice(0, 4) });
}

function addedDay(startAt: Date, now: Date, fmt: Formatter): string {
  const day = localDate(startAt, fmt.timeZone);
  const today = localDate(now, fmt.timeZone);
  const daysAgo = Math.round((Date.parse(today) - Date.parse(day)) / DAY_MS);
  if (daysAgo === 0) return "today";
  if (daysAgo === 1) return "yesterday";
  if (daysAgo >= 2 && daysAgo <= 6) return fmt.weekday(day);
  return entryDate(startAt, now, fmt);
}

/** The toast after a manual add: how much was added and the day it landed on, so an entry on another day isn't a mystery. */
export function addedMessage(seconds: number, startAt: Date, now: Date, fmt: Formatter): string {
  return `Added ${fmt.duration(seconds)} to ${addedDay(startAt, now, fmt)}.`;
}
