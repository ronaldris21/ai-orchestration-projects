/** What the date picker shows and offers. Pure: every date is a local civil date ("YYYY-MM-DD"). */
import { addDays, startOfWeekDate, type WeekStart } from "@/lib/time";
import { rangeLabel, type CalendarView } from "./nav";

export type Preset = { label: "Today" | "Yesterday" | "This week" | "Last week"; view: CalendarView; date?: string };

/** A preset names a range, so it also picks the view that shows it. No date means "now", which stays right after midnight. */
export function presets(today: string): Preset[] {
  return [
    { label: "Today", view: "day" },
    { label: "Yesterday", view: "day", date: addDays(today, -1) },
    { label: "This week", view: "week" },
    { label: "Last week", view: "week", date: addDays(today, -7) },
  ];
}

type Shown = { view: CalendarView; date: string; today: string; weekStartsOn: WeekStart };

const holds = (preset: Preset, { view, date, today, weekStartsOn }: Shown) => {
  if (preset.view !== view) return false;
  const of = preset.date ?? today;
  return view === "day" ? of === date : startOfWeekDate(of, weekStartsOn) === startOfWeekDate(date, weekStartsOn);
};

/** The date field's text: the preset that names what is on screen, else the dates themselves. */
export function rangeName(view: CalendarView, date: string, today: string, weekStartsOn: WeekStart): string {
  return presets(today).find((p) => holds(p, { view, date, today, weekStartsOn }))?.label ?? rangeLabel(view, date, weekStartsOn);
}

/** "2026-03" moved by whole months. */
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

/** The month's weeks, seven cells each, null outside the month. */
export function monthWeeks(month: string, weekStartsOn: WeekStart): (string | null)[][] {
  const weeks: (string | null)[][] = [];
  for (let day = startOfWeekDate(`${month}-01`, weekStartsOn); day.slice(0, 7) <= month; day = addDays(day, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(day, i)).map((d) => (d.startsWith(month) ? d : null)));
  }
  return weeks;
}

/** The same day of the month `by` months away, or that month's last day when it is shorter. */
function sameDayIn(date: string, by: number): string {
  const month = shiftMonth(date.slice(0, 7), by);
  const last = addDays(`${shiftMonth(month, 1)}-01`, -1);
  const same = `${month}-${date.slice(8)}`;
  return same < last ? same : last;
}

const MOVES: Record<string, (date: string, weekStartsOn: WeekStart) => string> = {
  ArrowLeft: (d) => addDays(d, -1),
  ArrowRight: (d) => addDays(d, 1),
  ArrowUp: (d) => addDays(d, -7),
  ArrowDown: (d) => addDays(d, 7),
  Home: (d, w) => startOfWeekDate(d, w),
  End: (d, w) => addDays(startOfWeekDate(d, w), 6),
  PageUp: (d) => sameDayIn(d, -1),
  PageDown: (d) => sameDayIn(d, 1),
};

/** Where a key moves the focused day, or null when the key is not one of the grid's. */
export function moveDate(date: string, key: string, weekStartsOn: WeekStart): string | null {
  return MOVES[key]?.(date, weekStartsOn) ?? null;
}
