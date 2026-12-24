import type { Metadata } from "next";
import { ExportLink } from "@/components/reports/export-link";
import { WeeklyParamsProvider } from "@/components/reports/report-navigation";
import { SummaryResults, SummaryUpdatingProvider } from "@/components/reports/summary-updating";
import { WeeklyControls, WeeklyGrouping } from "@/components/reports/weekly-controls";
import { WeeklyGrid } from "@/components/reports/weekly-grid";
import { isFiltered, knownFilters } from "@/lib/reports/filters";
import { serializeWeeklyParams } from "@/lib/reports/weekly-url";
import { localDate } from "@/lib/time";
import { getReportFilterOptions, getWeeklyReport } from "@/server/reports";
import { openWeeklyReport, type ReportSearchParams } from "../open-report";

export const metadata: Metadata = { title: "Weekly report" };

export default async function Page({ searchParams }: { searchParams: ReportSearchParams }) {
  const { fmt, asked, input } = await openWeeklyReport(searchParams);
  const [options, result] = await Promise.all([getReportFilterOptions(), getWeeklyReport(input)]);
  if (!result.ok) throw new Error(`weekly report: ${result.error}`);
  const report = result.value;
  // The controls show the week and the filters the report applied.
  const params = { ...asked, from: report.days[0]!, to: report.days.at(-1)!, filters: knownFilters(asked.filters, options) };

  return (
    <SummaryUpdatingProvider>
      <WeeklyParamsProvider served={params}>
        <div className="flex flex-col gap-3">
          <WeeklyControls
            options={options}
            today={localDate(new Date(), fmt.timeZone)}
            weekStartsOn={fmt.weekStartsOn}
            action={<ExportLink report="weekly" query={serializeWeeklyParams(params)} />}
          />
          <SummaryResults>
            <WeeklyGrid report={report} group={params.group} filtered={isFiltered(params.filters)} fmt={fmt} controls={<WeeklyGrouping canSeeTeam={options.team !== null} />} />
          </SummaryResults>
          <p className="text-xs text-muted-foreground">A running timer isn&apos;t included until you stop it.</p>
        </div>
      </WeeklyParamsProvider>
    </SummaryUpdatingProvider>
  );
}
