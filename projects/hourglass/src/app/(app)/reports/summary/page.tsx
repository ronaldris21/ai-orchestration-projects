import type { Metadata } from "next";
import { SummaryBarChart } from "@/components/reports/summary-bar-chart";
import { SummaryDonut } from "@/components/reports/summary-donut";
import { SummaryFilters } from "@/components/reports/summary-filters";
import { SummaryTable } from "@/components/reports/summary-table";
import { SummaryResults, SummaryUpdatingProvider } from "@/components/reports/summary-updating";
import { isFiltered, knownFilters, parseReportFilters } from "@/lib/reports/filters";
import { defaultRange, matchPreset, summaryPresets } from "@/lib/reports/ranges";
import { parseSummaryParams } from "@/lib/reports/summary-url";
import { createFormatter, displayPrefs } from "@/lib/format";
import { getContext } from "@/server/context";
import { getReportFilterOptions, getSummaryChart, getSummaryReport } from "@/server/reports";

export const metadata: Metadata = { title: "Summary report" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const LABELS = { project: "Project", client: "Client", user: "User", tag: "Tag", description: "Description" } as const;

export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await getContext();
  const fmt = createFormatter(displayPrefs(ctx.user));
  const zone = { now: new Date(), timeZone: fmt.timeZone, weekStartsOn: fmt.weekStartsOn };
  const raw = await searchParams;
  const asked = { ...parseSummaryParams(raw, defaultRange(zone)), filters: parseReportFilters(raw) };
  const [options, result, chart] = await Promise.all([getReportFilterOptions(), getSummaryReport(asked), getSummaryChart(asked)]);
  // The controls show what the report applied, so ids the server dropped are left out of them.
  const params = { ...asked, filters: knownFilters(asked.filters, options) };
  if (!result.ok) throw new Error(`summary report: ${result.error}`);
  if (!chart.ok) throw new Error(`summary chart: ${chart.error}`);
  const report = result.value;
  const tagged = params.group === "tag" || params.sub === "tag";
  const subLabel = params.sub ? LABELS[params.sub] : null;
  const table = <SummaryTable report={report} groupLabel={LABELS[params.group]} subLabel={subLabel} filtered={isFiltered(params.filters)} />;

  return (
    <SummaryUpdatingProvider>
      <div className="flex flex-col gap-6">
        <SummaryFilters params={params} options={options} presets={summaryPresets(zone)} activePreset={matchPreset(params, zone)} />
        <SummaryResults>
          <dl data-testid="summary-totals" className="flex flex-wrap gap-x-12 gap-y-4 rounded-lg border bg-card p-4 shadow-xs">
            <div>
              <dt className="text-xs text-muted-foreground">Total</dt>
              <dd data-testid="summary-total" className="text-xl font-semibold tabular-nums">
                {fmt.duration(report.totalSeconds)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">Billable</dt>
              <dd data-testid="summary-billable" className="text-xl font-semibold tabular-nums">
                {fmt.duration(report.billableSeconds)}
              </dd>
            </div>
          </dl>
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
