// The weekly report's state and its URL form (CLK-22). It reads and writes the same `from`, `to`, `group` and filter
// parameters as the other reports, and shows the week that holds `from`.
import { addDays } from "@/lib/time";
import { parseReportFilters, type ReportFilterState } from "./filters";
import { parseSummaryParams, serializeSummaryParams, type SummaryParams } from "./summary-url";

export const WEEKLY_GROUPS = ["project", "user"] as const;
export type WeeklyGroup = (typeof WEEKLY_GROUPS)[number];
export type WeeklyParams = SummaryParams & { group: WeeklyGroup; sub: null; idle: boolean; filters: ReportFilterState };

type RawParams = Record<string, string | string[] | undefined>;

/** `today` is the viewer's civil date: with no valid range in the URL, the report shows its week. */
export function parseWeeklyParams(raw: RawParams, today: string): WeeklyParams {
  const { from, to, group } = parseSummaryParams(raw, { from: today, to: addDays(today, 6) });
  return { from, to, group: group === "user" ? "user" : "project", sub: null, idle: raw.idle === "1", filters: parseReportFilters(raw) };
}

export function serializeWeeklyParams(params: WeeklyParams): string {
  return `${serializeSummaryParams(params)}${params.idle ? "&idle=1" : ""}`;
}
