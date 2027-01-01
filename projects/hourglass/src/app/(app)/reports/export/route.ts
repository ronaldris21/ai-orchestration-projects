// GET /reports/export?report=…&<the report page's own query> (CLK-23). The page's parsers read the query, so the file
// covers the range, grouping and filters on screen. getContext(), inside them, sends a signed-out caller to /login.
import type { NextRequest } from "next/server";
import { z } from "zod";
import { reportAnsweredError } from "@/instrumentation-node";
import { sanitizeError } from "@/lib/error-log";
import { MAX_FILTER_ID_LENGTH, MAX_FILTER_IDS, type ReportFilterState } from "@/lib/reports/filters";
import { getContext } from "@/server/context";
import { detailedCsv, dropsFilter, summaryCsv, weeklyCsv } from "@/server/export/report-csv";
import { headRefused, linkedWorkspace, refuse, refuseLink, sendFile, type AddRows, type Written } from "@/server/export/send-file";
import { openReport, openWeeklyReport, type ReportSearchParams } from "../open-report";

const REPORTS = ["summary", "detailed", "weekly"] as const;
type Report = (typeof REPORTS)[number];
// The longest value a report page writes is a full list of ids.
const MAX_VALUE_LENGTH = MAX_FILTER_IDS * (MAX_FILTER_ID_LENGTH + 1);
const querySchema = z.object({ report: z.enum(REPORTS) }).catchall(z.string().max(MAX_VALUE_LENGTH));
const REFUSED_LINK = {
  other: "This link is for a workspace you are not in now. Open the report again and export it there.",
  unnamed: "This link doesn't say which workspace it is for. Open the report again and export it from there.",
};
/** Postgres's code for a statement cut by statement_timeout. */
const QUERY_CANCELED = "57014";

type Asked = { userId: string; filters: ReportFilterState; write: (add: AddRows) => ReturnType<typeof detailedCsv> };
const BUILD: Record<Report, (query: ReportSearchParams) => Promise<Asked>> = {
  summary: async (query) => {
    const { ctx, asked } = await openReport(query);
    return { userId: ctx.user.id, filters: asked.filters, write: (add) => summaryCsv(asked, add) };
  },
  detailed: async (query) => {
    const { ctx, asked } = await openReport(query);
    return { userId: ctx.user.id, filters: asked.filters, write: (add) => detailedCsv(asked, add) };
  },
  weekly: async (query) => {
    const { ctx, input } = await openWeeklyReport(query);
    return { userId: ctx.user.id, filters: input.filters, write: (add) => weeklyCsv(input, add) };
  },
};

async function answer(report: Report, query: ReportSearchParams, request: NextRequest): Promise<Response> {
  const { userId, filters, write } = await BUILD[report](query);
  return sendFile({
    request,
    userId,
    advice: "Choose a shorter date range or add filters.",
    write: async (add): Promise<Written> => {
      if (await dropsFilter(filters)) {
        return { ok: false, error: "Some filters in this link aren't available in this workspace, so the file would hold more than you asked for. Reload the report and export again." };
      }
      const result = await write(add);
      // Only the report and its validated dates: no workspace or customer name.
      return result.ok ? { ok: true, name: `hourglass-${report}-${result.value.from}-${result.value.to}.csv` } : result;
    },
  });
}

export function HEAD() {
  return headRefused();
}

export async function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  // Before anything else, so that the parsers' own getContext() gets the context this settles.
  try {
    await getContext({ workspaceId: linkedWorkspace.parse(params.get("workspace")) });
  } catch (err) {
    return refuseLink(err, request, "/(app)/reports/export", REFUSED_LINK);
  }
  // A repeated parameter counts once, by its first value, as on the pages.
  const keys = [...params.keys()].filter((key) => key !== "workspace");
  const query = querySchema.safeParse(Object.fromEntries(keys.map((key) => [key, params.get(key)])));
  if (!query.success) return refuse("Invalid export options.", 400);
  try {
    return await answer(query.data.report, Promise.resolve(query.data), request);
  } catch (err) {
    if (sanitizeError(err).pgCode !== QUERY_CANCELED) throw err;
    await reportAnsweredError(err, request, "/(app)/reports/export");
    return refuse("The export took too long. Choose a shorter date range or add filters.", 503);
  }
}
