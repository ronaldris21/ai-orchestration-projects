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

/** The link to a view; without a date it means today, so "Today" stays right after midnight. The default zoom is left out. */
export function calendarHref(view: CalendarView, date?: string, slot: Slot = DEFAULT_SLOT): string {
  const query = [`view=${view}`, date && `date=${date}`, slot !== DEFAULT_SLOT && `zoom=${slot}`];
  return `/calendar?${query.filter(Boolean).join("&")}`;
}

const label = (date: string, pattern: string) => formatInTimeZone(new Date(`${date}T12:00:00Z`), "UTC", pattern);

/** A civil date in a date-fns pattern, for the calendar's fixed names: month titles and weekday names. */
export const civilLabel = label;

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

export const PRESETS = ["Today", "Yesterday", "This week", "Last week"] as const;
export type Preset = (typeof PRESETS)[number];

/** The view and date a preset stands for. No date means "today", so the link stays right after midnight. */
export function presetTarget(preset: Preset, today: string): { view: CalendarView; date?: string } {
  if (preset === "Today") return { view: "day" };
  if (preset === "Yesterday") return { view: "day", date: addDays(today, -1) };
  if (preset === "This week") return { view: "week" };
  return { view: "week", date: addDays(today, -7) };
}

/** What the date field says: the preset that shows these dates, else the range itself. */
export function dateFieldLabel(view: CalendarView, date: string, today: string, weekStartsOn: WeekStart): string {
  const shown = visibleDates(view, date, weekStartsOn)[0];
  const preset = PRESETS.find((p) => {
    const target = presetTarget(p, today);
    return target.view === view && visibleDates(view, target.date ?? today, weekStartsOn)[0] === shown;
  });
  return preset ?? rangeLabel(view, date, weekStartsOn);
}

/** The first day of the month `months` away from the month that holds `date`. */
export function monthStart(date: string, months = 0): string {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7)) - 1 + months;
  return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
}

/** A month as rows of seven, from `weekStartsOn`; the cells of neighbouring months are null. */
export function monthWeeks(month: string, weekStartsOn: WeekStart): (string | null)[][] {
  const first = startOfWeekDate(month, weekStartsOn);
  const weeks: (string | null)[][] = [];
  for (let day = first; day < monthStart(month, 1); day = addDays(day, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(day, i)).map((d) => (d.slice(0, 7) === month.slice(0, 7) ? d : null)));
  }
  return weeks;
}
