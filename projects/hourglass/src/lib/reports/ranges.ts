import { addMonth, monthOf } from "@/lib/calendar/picker";
import { addDays, localDate, rangePreset, RANGE_PRESET_NAMES, type RangePresetName, type ZoneOptions } from "@/lib/time";
import { isCivilDate, type DateRange } from "./summary-url";

type Options = ZoneOptions & { now: Date };

export const PRESET_LABELS: Record<RangePresetName, string> = {
  today: "Today",
  yesterday: "Yesterday",
  thisWeek: "This week",
  lastWeek: "Last week",
  thisMonth: "This month",
  lastMonth: "Last month",
  thisYear: "This year",
  last30Days: "Last 30 days",
};

export type SummaryPreset = DateRange & { name: RangePresetName; label: string };

/** Each CLK-6 preset as inclusive civil dates: the half-open range's end instant is midnight after the last day. */
export function summaryPresets(options: Options): SummaryPreset[] {
  return RANGE_PRESET_NAMES.map((name) => {
    const { start, end } = rangePreset(name, options);
    return { name, label: PRESET_LABELS[name], from: localDate(start, options.timeZone), to: addDays(localDate(end, options.timeZone), -1) };
  });
}

export function defaultRange(options: Options): DateRange {
  const { from, to } = summaryPresets(options).find((p) => p.name === "thisWeek")!;
  return { from, to };
}

export function matchPreset(range: DateRange, options: Options): RangePresetName | null {
  return summaryPresets(options).find((p) => p.from === range.from && p.to === range.to)?.name ?? null;
}

const lastDayOfMonth = (date: string) => addDays(`${addMonth(monthOf(date), 1)}-01`, -1);
/**
 * The period before or after a range: whole months move by that many months, anything else by its number of days.
 * Null when it would leave the supported years.
 */
export function shiftRange({ from, to }: DateRange, by: 1 | -1): DateRange | null {
  let next: DateRange;
  if (from.endsWith("-01") && to === lastDayOfMonth(to)) {
    const months = (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7)) + 1;
    next = { from: `${addMonth(monthOf(from), by * months)}-01`, to: lastDayOfMonth(`${addMonth(monthOf(to), by * months)}-01`) };
  } else {
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
    next = { from: addDays(from, by * days), to: addDays(to, by * days) };
  }
  return isCivilDate(next.from) && isCivilDate(next.to) ? next : null;
}
