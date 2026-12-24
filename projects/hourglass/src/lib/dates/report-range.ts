/** What the reports' date field chooses. Pure: every date is a local civil date ("YYYY-MM-DD"). */
import { addDays, startOfWeekDate, type WeekStart } from "@/lib/time";

export type Range = { from: string; to: string };

/** The range between two chosen days, whichever was chosen first. */
export function between(a: string, b: string): Range {
  return a <= b ? { from: a, to: b } : { from: b, to: a };
}

/** The whole week that holds `day`. */
export function weekOf(day: string, weekStartsOn: WeekStart): Range {
  const from = startOfWeekDate(day, weekStartsOn);
  return { from, to: addDays(from, 6) };
}
