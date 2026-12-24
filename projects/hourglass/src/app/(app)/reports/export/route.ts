// GET /reports/export?report=…&<the report page's own query> (CLK-23). The page's parsers read the query, so the file
// covers the range, grouping and filters on screen. getContext(), inside them, sends a signed-out caller to /login.
import type { NextRequest } from "next/server";
import { z } from "zod";
import { MAX_FILTER_ID_LENGTH, MAX_FILTER_IDS } from "@/lib/reports/filters";
import { detailedCsv, summaryCsv, weeklyCsv, type CsvFile } from "@/server/export/report-csv";
import type { ReportResult } from "@/server/reports";
import { openReport, openWeeklyReport, type ReportSearchParams } from "../open-report";

const REPORTS = ["summary", "detailed", "weekly"] as const;
// The longest value a report page writes is a full list of ids.
const MAX_VALUE_LENGTH = MAX_FILTER_IDS * (MAX_FILTER_ID_LENGTH + 1);
const querySchema = z.object({ report: z.enum(REPORTS) }).catchall(z.string().max(MAX_VALUE_LENGTH));

const BUILD: Record<(typeof REPORTS)[number], (query: ReportSearchParams) => Promise<ReportResult<CsvFile>>> = {
  summary: async (query) => summaryCsv((await openReport(query)).asked),
  detailed: async (query) => detailedCsv((await openReport(query)).asked),
  weekly: async (query) => weeklyCsv((await openWeeklyReport(query)).input),
};

const refuse = (message: string) => new Response(message, { status: 400, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  // A repeated parameter counts once, by its first value, as on the pages.
  const query = querySchema.safeParse(Object.fromEntries([...params.keys()].map((key) => [key, params.get(key)])));
  if (!query.success) return refuse("Invalid export options.");
  const { report } = query.data;
  const result = await BUILD[report](Promise.resolve(query.data));
  if (!result.ok) return refuse(result.error);
  const { from, to, csv } = result.value;
  return new Response(csv, {
    headers: {
      "content-type": "text/csv; charset=utf-8",
      // Only the report and its validated dates: no workspace or customer name.
      "content-disposition": `attachment; filename="hourglass-${report}-${from}-${to}.csv"`,
      "cache-control": "private, no-store",
    },
  });
}
