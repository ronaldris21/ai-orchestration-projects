import { parseReportFilters } from "@/lib/reports/filters";
import { defaultRange } from "@/lib/reports/ranges";
import { parseSummaryParams } from "@/lib/reports/summary-url";
import { DEFAULT_WEEK_STARTS_ON } from "@/lib/time";
import { getContext } from "@/server/context";

export type ReportSearchParams = Promise<Record<string, string | string[] | undefined>>;

/** What every report page starts from: the viewer, their "now" and zone, and the range, grouping and filters the URL asks for. */
export async function openReport(searchParams: ReportSearchParams) {
  const ctx = await getContext();
  const raw = await searchParams;
  const zone = { now: new Date(), timeZone: ctx.user.timezone, weekStartsOn: DEFAULT_WEEK_STARTS_ON };
  return { ctx, raw, zone, asked: { ...parseSummaryParams(raw, defaultRange(zone)), filters: parseReportFilters(raw) } };
}
