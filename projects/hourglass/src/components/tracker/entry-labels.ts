import type { Formatter } from "@/lib/format";
import { localDate } from "@/lib/time";

const DAY_MS = 86_400_000;

function addedDay(startAt: Date, now: Date, fmt: Formatter): string {
  const day = localDate(startAt, fmt.timeZone);
  const today = localDate(now, fmt.timeZone);
  const daysAgo = Math.round((Date.parse(today) - Date.parse(day)) / DAY_MS);
  if (daysAgo === 0) return "today";
  if (daysAgo === 1) return "yesterday";
  if (daysAgo >= 2 && daysAgo <= 6) return fmt.weekday(day);
  return fmt.date(day, { weekday: true, year: day.slice(0, 4) !== today.slice(0, 4) });
}

/** The toast after a manual add: how much was added and the day it landed on, so an entry on another day isn't a mystery. */
export function addedMessage(seconds: number, startAt: Date, now: Date, fmt: Formatter): string {
  return `Added ${fmt.duration(seconds)} to ${addedDay(startAt, now, fmt)}.`;
}
