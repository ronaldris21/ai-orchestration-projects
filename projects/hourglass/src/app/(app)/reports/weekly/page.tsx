import type { Metadata } from "next";
import { WeekField } from "@/components/reports/date-field";
import { ExportLink } from "@/components/reports/export-link";
import { ReportStateProvider } from "@/components/reports/report-state";
import { ReportToolbar } from "@/components/reports/report-toolbar";
import { SummaryResults, SummaryUpdatingProvider } from "@/components/reports/summary-updating";
import { WeeklyGrouping } from "@/components/reports/weekly-controls";
import { WeeklyGrid } from "@/components/reports/weekly-grid";
import { isFiltered, knownFilters } from "@/lib/reports/filters";
import { summaryPresets } from "@/lib/reports/ranges";
import { serializeWeeklyParams } from "@/lib/reports/weekly-url";
import { localDate } from "@/lib/time";
import { getReportFilterOptions, getWeeklyReport } from "@/server/reports";
import { openWeeklyReport, type ReportSearchParams } from "../open-report";

export const metadata: Metadata = { title: "Weekly report" };

const WEEK_PRESETS = ["thisWeek", "lastWeek"];

export default async function Page({ searchParams }: { searchParams: ReportSearchParams }) {
  const { fmt, asked, input } = await openWeeklyReport(searchParams);
  const [options, result] = await Promise.all([getReportFilterOptions(), getWeeklyReport(input)]);
  if (!result.ok) throw new Error(`weekly report: ${result.error}`);
  const report = result.value;
  // The controls show the week and the filters the report applied.
  const params = { ...asked, from: report.days[0]!, to: report.days.at(-1)!, filters: knownFilters(asked.filters, options) };
  const zone = { now: new Date(), timeZone: fmt.timeZone, weekStartsOn: fmt.weekStartsOn };
  const presets = summaryPresets(zone).filter((p) => WEEK_PRESETS.includes(p.name));
  // Only a caller who may filter by people (owner or admin) has other members to list.
  const grouping = <WeeklyGrouping canListIdle={options.team !== null} />;

  return (
    <SummaryUpdatingProvider>
      <ReportStateProvider served={params} weekly>
        <div className="flex flex-col gap-3">
          <ReportToolbar options={options} date={<WeekField presets={presets} today={localDate(zone.now, zone.timeZone)} />} action={<ExportLink report="weekly" query={serializeWeeklyParams(params)} />} />
          <SummaryResults>
            <WeeklyGrid report={report} group={params.group} filtered={isFiltered(params.filters)} fmt={fmt} controls={grouping} />
          </SummaryResults>
          <p className="text-xs text-muted-foreground">A running timer isn&apos;t included until you stop it.</p>
        </div>
      </ReportStateProvider>
    </SummaryUpdatingProvider>
  );
}
