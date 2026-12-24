import type { Metadata } from "next";
import { DetailedPager } from "@/components/reports/detailed-pager";
import { DetailedTable } from "@/components/reports/detailed-table";
import { ExportLink } from "@/components/reports/export-link";
import { ReportHead, SHEET } from "@/components/reports/report-head";
import { ReportState } from "@/components/reports/report-state";
import { ReportToolbar } from "@/components/reports/report-toolbar";
import { SummaryResults, SummaryUpdatingProvider } from "@/components/reports/summary-updating";
import { PickerCatalogProvider } from "@/components/tracker/picker-catalog";
import { isFiltered, knownFilters } from "@/lib/reports/filters";
import { summaryPresets } from "@/lib/reports/ranges";
import { parsePage, serializeSummaryParams } from "@/lib/reports/summary-url";
import { localDate } from "@/lib/time";
import { loadPickerCatalog } from "@/server/picker-catalog";
import { getDetailedReport, getReportFilterOptions } from "@/server/reports";
import { openReport, type ReportSearchParams } from "../open-report";

export const metadata: Metadata = { title: "Detailed report" };

export default async function Page({ searchParams }: { searchParams: ReportSearchParams }) {
  const { ctx, fmt, raw, zone, asked } = await openReport(searchParams);
  const [options, result, catalog] = await Promise.all([getReportFilterOptions(), getDetailedReport({ ...asked, page: parsePage(raw.page) }), loadPickerCatalog(ctx)]);
  // The controls show what the report applied, so ids the server dropped are left out of them.
  const params = { ...asked, filters: knownFilters(asked.filters, options) };
  if (!result.ok) throw new Error(`detailed report: ${result.error}`);
  const report = result.value;
  const query = serializeSummaryParams(params);

  return (
    <SummaryUpdatingProvider>
      <ReportState served={params}>
        <PickerCatalogProvider {...catalog}>
          <div className="flex flex-col gap-4">
            <ReportToolbar options={options} presets={summaryPresets(zone)} today={localDate(zone.now, zone.timeZone)} />
            <SummaryResults>
              <div className="flex flex-col gap-3">
                <div className={SHEET}>
                  <ReportHead totalSeconds={report.totalSeconds} billableSeconds={report.billableSeconds} fmt={fmt} action={<ExportLink report="detailed" query={query} />} />
                  <DetailedTable entries={report.entries} now={zone.now} timeZone={fmt.timeZone} showUser={options.team !== null} filtered={isFiltered(params.filters)} />
                </div>
                <DetailedPager page={report.page} pageCount={report.pageCount} pageSize={report.pageSize} count={report.count} query={query} />
              </div>
            </SummaryResults>
            <p className="text-xs text-muted-foreground">A running timer isn&apos;t included until you stop it.</p>
          </div>
        </PickerCatalogProvider>
      </ReportState>
    </SummaryUpdatingProvider>
  );
}
