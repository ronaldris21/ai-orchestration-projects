/**
 * What the calendar shows and how to move around it. Pure: the URL (`?view=week&date=2026-03-11`) is the only state, and
 * every date is a local civil date ("YYYY-MM-DD") in the user's time zone.
 */
import { formatInTimeZone } from "date-fns-tz";
import { isCivilDate } from "@/lib/reports/summary-url";
import { addDays, localDate, startOfWeekDate, type WeekStart } from "@/lib/time";

export const VIEWS = ["week", "day"] as const;
export type CalendarView = (typeof VIEWS)[number];
export type CalendarParams = { view: CalendarView; date: string };

type Raw = Record<string, string | string[] | undefined>;

/** The view and date a request asks for. Anything that is not a real date in 2000 to 2100, or a known view, means the default: this week. */
export function parseCalendarParams(raw: Raw, { now, timeZone }: { now: Date; timeZone: string }): CalendarParams {
  const view = VIEWS.find((v) => v === raw.view) ?? "week";
  const date = typeof raw.date === "string" && isCivilDate(raw.date) ? raw.date : localDate(now, timeZone);
  return { view, date };
}

/** The local dates the view draws: the whole week that holds `date`, starting on `weekStartsOn`, or just `date`. */
export function visibleDates(view: CalendarView, date: string, weekStartsOn: WeekStart): string[] {
  if (view === "day") return [date];
  const first = startOfWeekDate(date, weekStartsOn);
  return Array.from({ length: 7 }, (_, i) => addDays(first, i));
}

/** `date` moved one view forward (1) or back (-1). */
export function shiftDate(view: CalendarView, date: string, direction: 1 | -1): string {
  return addDays(date, (view === "week" ? 7 : 1) * direction);
}

/** The link to a view; without a date it means today, so "Today" stays right after midnight. */
export function calendarHref(view: CalendarView, date?: string): string {
  return date ? `/calendar?view=${view}&date=${date}` : `/calendar?view=${view}`;
}

/** A civil date ("YYYY-MM-DD") in a date-fns pattern: the calendar's one date formatter. */
export const formatCivil = (date: string, pattern: string): string => formatInTimeZone(new Date(`${date}T12:00:00Z`), "UTC", pattern);

/** "Mar 9 – 15, 2026", "Mar 30 – Apr 5, 2026", "Dec 28, 2026 – Jan 3, 2027" or, for a day, "Wed, Mar 11, 2026". */
export function rangeLabel(view: CalendarView, date: string, weekStartsOn: WeekStart): string {
  if (view === "day") return formatCivil(date, "EEE, MMM d, yyyy");
  const dates = visibleDates(view, date, weekStartsOn);
  const first = dates[0]!;
  const last = dates[dates.length - 1]!;
  if (first.slice(0, 4) !== last.slice(0, 4)) return `${formatCivil(first, "MMM d, yyyy")} – ${formatCivil(last, "MMM d, yyyy")}`;
  if (first.slice(0, 7) !== last.slice(0, 7)) return `${formatCivil(first, "MMM d")} – ${formatCivil(last, "MMM d, yyyy")}`;
  return `${formatCivil(first, "MMM d")} – ${formatCivil(last, "d, yyyy")}`;
}
