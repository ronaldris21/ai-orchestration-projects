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

/** The zoom steps: how many minutes one 60px row of the grid stands for, most zoomed in first. */
export const SLOT_MINUTES = [5, 10, 15, 30, 60, 120] as const;
export type SlotMinutes = (typeof SLOT_MINUTES)[number];
export const DEFAULT_SLOT: SlotMinutes = 60;

/** The `zoom` URL parameter; anything that is not one of the steps means the default. */
export function parseSlot(raw: string | null | undefined): SlotMinutes {
  return SLOT_MINUTES.find((m) => String(m) === raw) ?? DEFAULT_SLOT;
}

/** The link to a view; without a date it means today, so "Today" stays right after midnight. A zoom other than the default is kept. */
export function calendarHref(view: CalendarView, date?: string, slot: SlotMinutes = DEFAULT_SLOT): string {
  const href = date ? `/calendar?view=${view}&date=${date}` : `/calendar?view=${view}`;
  return slot === DEFAULT_SLOT ? href : `${href}&zoom=${slot}`;
}

export type Preset = { name: "Today" | "Yesterday" | "This week" | "Last week"; view: CalendarView; date: string };

/** The date picker's shortcuts, from the user's today. */
export function presets(today: string): Preset[] {
  return [
    { name: "Today", view: "day", date: today },
    { name: "Yesterday", view: "day", date: addDays(today, -1) },
    { name: "This week", view: "week", date: today },
    { name: "Last week", view: "week", date: addDays(today, -7) },
  ];
}

/** The shortcut that shows exactly what is on screen, if any. */
export function activePreset(view: CalendarView, date: string, today: string, weekStartsOn: WeekStart): Preset | undefined {
  const same = (other: string) => (view === "day" ? other === date : startOfWeekDate(other, weekStartsOn) === startOfWeekDate(date, weekStartsOn));
  return presets(today).find((p) => p.view === view && same(p.date));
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
