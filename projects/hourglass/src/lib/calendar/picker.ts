/** The date picker's rules: presets, the field's label, month grids and keyboard movement. Pure, on civil dates. */
import { addDays, startOfWeekDate, type WeekStart } from "@/lib/time";
import { formatCivil, rangeLabel, visibleDates, type CalendarView } from "./nav";

export type Preset = {
  label: "Today" | "Yesterday" | "This week" | "Last week";
  view: CalendarView;
  /** The date the preset shows. */
  date: string;
  /** True when the URL leaves the date out, so the preset stays right after midnight. */
  current: boolean;
};

export function presets(today: string): Preset[] {
  return [
    { label: "Today", view: "day", date: today, current: true },
    { label: "Yesterday", view: "day", date: addDays(today, -1), current: false },
    { label: "This week", view: "week", date: today, current: true },
    { label: "Last week", view: "week", date: addDays(today, -7), current: false },
  ];
}

type Shown = { view: CalendarView; date: string; today: string; weekStartsOn: WeekStart };

/** The preset whose range is exactly what is shown. */
export function activePreset({ view, date, today, weekStartsOn }: Shown): Preset | undefined {
  const first = (v: CalendarView, d: string) => visibleDates(v, d, weekStartsOn)[0];
  return presets(today).find((p) => p.view === view && first(p.view, p.date) === first(view, date));
}

/** What the date field says: the preset's name, else the range. */
export const fieldLabel = (shown: Shown): string => activePreset(shown)?.label ?? rangeLabel(shown.view, shown.date, shown.weekStartsOn);

/** The month ("YYYY-MM") `months` after `month`. */
export function addMonths(month: string, months: number): string {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - 1 + months, 1)).toISOString().slice(0, 7);
}

/** The weeks that hold `month`, each seven dates starting on `weekStartsOn`; the ends spill into the months around it. */
export function monthWeeks(month: string, weekStartsOn: WeekStart): string[][] {
  const weeks: string[][] = [];
  for (let start = startOfWeekDate(`${month}-01`, weekStartsOn); start.slice(0, 7) <= month; start = addDays(start, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(start, i)));
  }
  return weeks;
}

export const monthTitle = (month: string): string => formatCivil(`${month}-01`, "MMMM yyyy");

const STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

/** The same day of the month `months` away, or that month's last day when it is shorter. */
function shiftMonth(date: string, months: number): string {
  const month = addMonths(date.slice(0, 7), months);
  const last = addDays(`${addMonths(month, 1)}-01`, -1);
  const same = `${month}-${date.slice(8)}`;
  return same > last ? last : same;
}

/** Where a key moves the focused day, or null for a key the grid doesn't use. */
export function moveDate(date: string, key: string, weekStartsOn: WeekStart): string | null {
  if (key in STEPS) return addDays(date, STEPS[key]!);
  if (key === "Home") return startOfWeekDate(date, weekStartsOn);
  if (key === "End") return addDays(startOfWeekDate(date, weekStartsOn), 6);
  if (key === "PageUp") return shiftMonth(date, -1);
  return key === "PageDown" ? shiftMonth(date, 1) : null;
}
