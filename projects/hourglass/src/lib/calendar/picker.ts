/** The date field and its picker: preset ranges, the month grids and keyboard moves. Pure, on civil dates ("YYYY-MM-DD"). */
import { addDays, startOfWeekDate, type WeekStart } from "@/lib/time";
import { rangeLabel, type CalendarView } from "./nav";

export const PRESETS = [
  { id: "today", label: "Today" },
  { id: "yesterday", label: "Yesterday" },
  { id: "thisWeek", label: "This week" },
  { id: "lastWeek", label: "Last week" },
] as const;
export type PresetId = (typeof PRESETS)[number]["id"];

type Now = { today: string; weekStartsOn: WeekStart };

/** Where a preset goes. Without a date the link means "now", so it stays right after midnight. */
export function presetTarget(id: PresetId, { today }: Now): { view: CalendarView; date?: string } {
  if (id === "today") return { view: "day" };
  if (id === "yesterday") return { view: "day", date: addDays(today, -1) };
  if (id === "thisWeek") return { view: "week" };
  return { view: "week", date: addDays(today, -7) };
}

/** The preset that names what the calendar shows, or null. */
export function presetFor(view: CalendarView, date: string, { today, weekStartsOn }: Now): PresetId | null {
  if (view === "day") {
    if (date === today) return "today";
    return date === addDays(today, -1) ? "yesterday" : null;
  }
  const week = startOfWeekDate(date, weekStartsOn);
  const current = startOfWeekDate(today, weekStartsOn);
  if (week === current) return "thisWeek";
  return week === addDays(current, -7) ? "lastWeek" : null;
}

/** What the date field reads: the preset's name, otherwise the range. */
export function fieldLabel(view: CalendarView, date: string, now: Now): string {
  const preset = presetFor(view, date, now);
  return PRESETS.find((p) => p.id === preset)?.label ?? rangeLabel(view, date, now.weekStartsOn);
}

/** `month` is "YYYY-MM". */
export const monthOf = (date: string): string => date.slice(0, 7);

export function addMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + by, 1)).toISOString().slice(0, 7);
}

/** The weeks of a month as rows of seven, with null where a day belongs to the neighbouring month. */
export function monthWeeks(month: string, weekStartsOn: WeekStart): (string | null)[][] {
  const weeks: (string | null)[][] = [];
  for (let day = startOfWeekDate(`${month}-01`, weekStartsOn); monthOf(day) <= month; day = addDays(day, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(day, i)).map((d) => (monthOf(d) === month ? d : null)));
  }
  return weeks;
}

/** The same day in another month, or that month's last day when it is shorter. */
function shiftMonth(date: string, by: number): string {
  const month = addMonth(monthOf(date), by);
  const last = addDays(`${addMonth(month, 1)}-01`, -1);
  const same = `${month}-${date.slice(8)}`;
  return same > last ? last : same;
}

const STEPS: Record<string, (date: string, weekStartsOn: WeekStart) => string> = {
  ArrowLeft: (d) => addDays(d, -1),
  ArrowRight: (d) => addDays(d, 1),
  ArrowUp: (d) => addDays(d, -7),
  ArrowDown: (d) => addDays(d, 7),
  Home: (d, w) => startOfWeekDate(d, w),
  End: (d, w) => addDays(startOfWeekDate(d, w), 6),
  PageUp: (d) => shiftMonth(d, -1),
  PageDown: (d) => shiftMonth(d, 1),
};

/** The date a key moves focus to in the month grid, or null when the key is not a move. */
export function moveDate(date: string, key: string, weekStartsOn: WeekStart): string | null {
  return STEPS[key]?.(date, weekStartsOn) ?? null;
}
