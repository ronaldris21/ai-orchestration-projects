// GET /reports/export?report=…&<the report page's own query> (CLK-23). The page's parsers read the query, so the file
// covers the range, grouping and filters on screen. getContext(), inside them, sends a signed-out caller to /login.
import type { NextRequest } from "next/server";
import { z } from "zod";
import { reportRequestError } from "@/instrumentation-node";
import { sanitizeError } from "@/lib/error-log";
import { MAX_FILTER_ID_LENGTH, MAX_FILTER_IDS, type ReportFilterState } from "@/lib/reports/filters";
import { detailedCsv, dropsFilter, summaryCsv, weeklyCsv, type CsvFile } from "@/server/export/report-csv";
import type { ReportResult } from "@/server/reports";
import { openReport, openWeeklyReport, type ReportSearchParams } from "../open-report";

const REPORTS = ["summary", "detailed", "weekly"] as const;
type Report = (typeof REPORTS)[number];
// The longest value a report page writes is a full list of ids.
const MAX_VALUE_LENGTH = MAX_FILTER_IDS * (MAX_FILTER_ID_LENGTH + 1);
const querySchema = z.object({ report: z.enum(REPORTS) }).catchall(z.string().max(MAX_VALUE_LENGTH));
/** Postgres's code for a statement cut by statement_timeout. */
const QUERY_CANCELED = "57014";

type Asked = { filters: ReportFilterState; write: () => Promise<ReportResult<CsvFile>> };
const BUILD: Record<Report, (query: ReportSearchParams) => Promise<Asked>> = {
  summary: async (query) => {
    const { asked } = await openReport(query);
    return { filters: asked.filters, write: () => summaryCsv(asked) };
  },
  detailed: async (query) => {
    const { asked } = await openReport(query);
    return { filters: asked.filters, write: () => detailedCsv(asked) };
  },
  weekly: async (query) => {
    const { input } = await openWeeklyReport(query);
    return { filters: input.filters, write: () => weeklyCsv(input) };
  },
};

const refuse = (message: string, status = 400) => new Response(message, { status, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

async function answer(report: Report, query: ReportSearchParams): Promise<Response> {
  const { filters, write } = await BUILD[report](query);
  if (await dropsFilter(filters)) {
    return refuse("Some filters in this link aren't available in this workspace, so the file would hold more than you asked for. Reload the report and export again.");
  }
  const result = await write();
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

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  // A repeated parameter counts once, by its first value, as on the pages.
  const query = querySchema.safeParse(Object.fromEntries([...params.keys()].map((key) => [key, params.get(key)])));
  if (!query.success) return refuse("Invalid export options.");
  try {
    return await answer(query.data.report, Promise.resolve(query.data));
  } catch (err) {
    if (sanitizeError(err).pgCode !== QUERY_CANCELED) throw err;
    // Answered here, so Next never reports it: log the line it would have.
    const sent = { path: request.nextUrl.pathname, method: request.method, headers: Object.fromEntries(request.headers) };
    await reportRequestError(err, sent, { routePath: "/(app)/reports/export", routeType: "route" });
    return refuse("The export took too long. Choose a shorter date range or add filters.", 503);
  }
}
