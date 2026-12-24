// The weekly report's state and its URL form (CLK-22). It reads and writes the same `from`, `to`, `group` and filter
// parameters as the other reports, and shows the week that holds `from`.
import { addDays } from "@/lib/time";
import { parseReportFilters, type ReportFilterState } from "./filters";
import { isCivilDate, parseSummaryParams, serializeSummaryParams, type SummaryParams } from "./summary-url";

export const WEEKLY_GROUPS = ["project", "user"] as const;
export type WeeklyGroup = (typeof WEEKLY_GROUPS)[number];
export const WEEKLY_GROUP_LABELS: Record<WeeklyGroup, string> = { project: "Project", user: "User" };
export type WeeklyParams = SummaryParams & { group: WeeklyGroup; sub: null; idle: boolean; filters: ReportFilterState };

type RawParams = Record<string, string | string[] | undefined>;

/** `today` is the viewer's civil date: with no valid range in the URL, the report shows its week. */
export function parseWeeklyParams(raw: RawParams, today: string): WeeklyParams {
  const { from, to, group } = parseSummaryParams(raw, { from: today, to: addDays(today, 6) });
  return { from, to, group: group === "user" ? "user" : "project", sub: null, idle: raw.idle === "1", filters: parseReportFilters(raw) };
}

export function serializeWeeklyParams(params: WeeklyParams): string {
  // A week at either end of the supported years runs past it. The other end of the week still names the same week.
  const from = isCivilDate(params.from) ? params.from : params.to;
  const to = isCivilDate(params.to) ? params.to : params.from;
  return `${serializeSummaryParams({ ...params, from, to })}${params.idle ? "&idle=1" : ""}`;
}
