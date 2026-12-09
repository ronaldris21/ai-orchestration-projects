import { addDays, localDate, rangePreset, RANGE_PRESET_NAMES, type RangePresetName, type ZoneOptions } from "@/lib/time";
import type { DateRange } from "./summary-url";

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
