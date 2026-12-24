import type { Metadata } from "next";
import { SummaryResults, SummaryUpdatingProvider } from "@/components/reports/summary-updating";
import { WeeklyControls } from "@/components/reports/weekly-controls";
import { WeeklyGrid } from "@/components/reports/weekly-grid";
import { createFormatter, displayPrefs } from "@/lib/format";
import { isFiltered, knownFilters } from "@/lib/reports/filters";
import { parseWeeklyParams } from "@/lib/reports/weekly-url";
import { localDate } from "@/lib/time";
import { getContext } from "@/server/context";
import { getReportFilterOptions, getWeeklyReport } from "@/server/reports";

export const metadata: Metadata = { title: "Weekly report" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await getContext();
  const fmt = createFormatter(displayPrefs(ctx.user));
  const asked = parseWeeklyParams(await searchParams, localDate(new Date(), fmt.timeZone));
  const [options, result] = await Promise.all([
    getReportFilterOptions(),
    getWeeklyReport({ day: asked.from, group: asked.group, idle: asked.idle, filters: asked.filters }),
  ]);
  if (!result.ok) throw new Error(`weekly report: ${result.error}`);
  const report = result.value;
  // The controls show the week and the filters the report applied.
  const params = { ...asked, from: report.days[0]!, to: report.days.at(-1)!, filters: knownFilters(asked.filters, options) };

  return (
    <SummaryUpdatingProvider>
      <div className="flex flex-col gap-6">
        <WeeklyControls params={params} options={options} />
        <SummaryResults>
          <WeeklyGrid report={report} group={params.group} filtered={isFiltered(params.filters)} fmt={fmt} />
        </SummaryResults>
        <p className="text-xs text-muted-foreground">A running timer isn&apos;t included until you stop it.</p>
      </div>
    </SummaryUpdatingProvider>
  );
}
