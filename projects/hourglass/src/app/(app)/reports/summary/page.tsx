import type { Metadata } from "next";
import { ExportLink } from "@/components/reports/export-link";
import { ReportTotals } from "@/components/reports/report-totals";
import { SummaryBarChart } from "@/components/reports/summary-bar-chart";
import { SummaryDonut } from "@/components/reports/summary-donut";
import { SummaryFilters } from "@/components/reports/summary-filters";
import { SummaryTable } from "@/components/reports/summary-table";
import { SummaryResults, SummaryUpdatingProvider } from "@/components/reports/summary-updating";
import { isFiltered, knownFilters } from "@/lib/reports/filters";
import { matchPreset, summaryPresets } from "@/lib/reports/ranges";
import { DIMENSION_LABELS, serializeSummaryParams } from "@/lib/reports/summary-url";
import { getReportFilterOptions, getSummaryChart, getSummaryReport } from "@/server/reports";
import { openReport, type ReportSearchParams } from "../open-report";

export const metadata: Metadata = { title: "Summary report" };

export default async function Page({ searchParams }: { searchParams: ReportSearchParams }) {
  const { fmt, zone, asked } = await openReport(searchParams);
  const [options, result, chart] = await Promise.all([getReportFilterOptions(), getSummaryReport(asked), getSummaryChart(asked)]);
  // The controls show what the report applied, so ids the server dropped are left out of them.
  const params = { ...asked, filters: knownFilters(asked.filters, options) };
  if (!result.ok) throw new Error(`summary report: ${result.error}`);
  if (!chart.ok) throw new Error(`summary chart: ${chart.error}`);
  const report = result.value;
  const tagged = params.group === "tag" || params.sub === "tag";
  const subLabel = params.sub ? DIMENSION_LABELS[params.sub] : null;
  const table = <SummaryTable report={report} groupLabel={DIMENSION_LABELS[params.group]} subLabel={subLabel} filtered={isFiltered(params.filters)} />;

  return (
    <SummaryUpdatingProvider>
      <div className="flex flex-col gap-6">
        <SummaryFilters params={params} options={options} presets={summaryPresets(zone)} activePreset={matchPreset(params, zone)} action={<ExportLink report="summary" query={serializeSummaryParams(params)} />} />
        <SummaryResults>
          <ReportTotals totalSeconds={report.totalSeconds} billableSeconds={report.billableSeconds} fmt={fmt} />
          {report.groups.length === 0 ? (
            table
          ) : (
            <>
              <SummaryBarChart unit={chart.value.unit} buckets={chart.value.buckets} />
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_18rem] lg:items-start">
                <div className="flex min-w-0 flex-col gap-2">
                  {table}
                  {tagged && (
                    <p data-testid="summary-tag-note" className="text-xs text-muted-foreground">
                      An entry with several tags counts in each tag&apos;s row, so tag rows can add up to more than the total.
                    </p>
                  )}
                </div>
                <SummaryDonut groups={report.groups} totalSeconds={report.totalSeconds} grouping={params.group} />
              </div>
            </>
          )}
        </SummaryResults>
        <p className="text-xs text-muted-foreground">A running timer isn&apos;t included until you stop it.</p>
      </div>
    </SummaryUpdatingProvider>
  );
}
