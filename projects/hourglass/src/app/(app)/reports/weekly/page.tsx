import type { Metadata } from "next";
import { ExportLink } from "@/components/reports/export-link";
import { WeeklyGrouping } from "@/components/reports/grouping-bar";
import { ReportHead, SHEET } from "@/components/reports/report-head";
import { ReportState } from "@/components/reports/report-state";
import { WeeklyToolbar } from "@/components/reports/report-toolbar";
import { SummaryResults, SummaryUpdatingProvider } from "@/components/reports/summary-updating";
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
      <ReportState served={params} weekly>
        <div className="flex flex-col gap-4">
          <WeeklyToolbar options={options} today={localDate(new Date(), fmt.timeZone)} />
          <SummaryResults>
            <div className={SHEET}>
              <ReportHead totalSeconds={report.totalSeconds} totalTestId="weekly-total" fmt={fmt} action={<ExportLink report="weekly" query={serializeWeeklyParams(params)} />}>
                <WeeklyGrouping canFilterPeople={options.team !== null} />
              </ReportHead>
              <WeeklyGrid report={report} group={params.group} filtered={isFiltered(params.filters)} fmt={fmt} />
            </div>
          </SummaryResults>
          <p className="text-xs text-muted-foreground">A running timer isn&apos;t included until you stop it.</p>
        </div>
      </ReportState>
    </SummaryUpdatingProvider>
  );
}
