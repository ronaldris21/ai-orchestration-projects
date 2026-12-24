/**
 * What the calendar shows and how to move around it. Pure: the URL (`?view=week&date=2026-03-11`) is the only state, and
 * every date is a local civil date ("YYYY-MM-DD") in the user's time zone.
 */
import { formatInTimeZone } from "date-fns-tz";
import { isCivilDate } from "@/lib/reports/summary-url";
import { addDays, localDate, startOfWeekDate, type WeekStart } from "@/lib/time";
import { DEFAULT_SLOT, type Slot } from "./zoom";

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

/**
 * The link to a view; without a date it means today, so "Today" stays right after midnight. A zoom level other than the
 * default travels with it.
 */
export function calendarHref(view: CalendarView, date?: string, slot?: Slot): string {
  return `/calendar?view=${view}${date ? `&date=${date}` : ""}${slot && slot !== DEFAULT_SLOT ? `&slot=${slot}` : ""}`;
}

const label = (date: string, pattern: string) => formatInTimeZone(new Date(`${date}T12:00:00Z`), "UTC", pattern);

/** "Mar 9 – 15, 2026", "Mar 30 – Apr 5, 2026", "Dec 28, 2026 – Jan 3, 2027" or, for a day, "Wed, Mar 11, 2026". */
export function rangeLabel(view: CalendarView, date: string, weekStartsOn: WeekStart): string {
  if (view === "day") return label(date, "EEE, MMM d, yyyy");
  const dates = visibleDates(view, date, weekStartsOn);
  const first = dates[0]!;
  const last = dates[dates.length - 1]!;
  if (first.slice(0, 4) !== last.slice(0, 4)) return `${label(first, "MMM d, yyyy")} – ${label(last, "MMM d, yyyy")}`;
  if (first.slice(0, 7) !== last.slice(0, 7)) return `${label(first, "MMM d")} – ${label(last, "MMM d, yyyy")}`;
  return `${label(first, "MMM d")} – ${label(last, "d, yyyy")}`;
}
