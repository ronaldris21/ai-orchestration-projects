import { createFormatter, displayPrefs } from "@/lib/format";
import { parseReportFilters } from "@/lib/reports/filters";
import { defaultRange } from "@/lib/reports/ranges";
import { parseSummaryParams } from "@/lib/reports/summary-url";
import { getContext } from "@/server/context";

export type ReportSearchParams = Promise<Record<string, string | string[] | undefined>>;

/** What every report page starts from: the viewer, their formats, "now", zone and week start, and the range, grouping and filters the URL asks for. */
export async function openReport(searchParams: ReportSearchParams) {
  const ctx = await getContext();
  const raw = await searchParams;
  const fmt = createFormatter(displayPrefs(ctx.user));
  const zone = { now: new Date(), timeZone: fmt.timeZone, weekStartsOn: fmt.weekStartsOn };
  return { ctx, fmt, raw, zone, asked: { ...parseSummaryParams(raw, defaultRange(zone)), filters: parseReportFilters(raw) } };
}
