import type { Metadata } from "next";
import { SummaryFilters } from "@/components/reports/summary-filters";
import { SummaryTable } from "@/components/reports/summary-table";
import { SummaryResults, SummaryUpdatingProvider } from "@/components/reports/summary-updating";
import { defaultRange, matchPreset, summaryPresets } from "@/lib/reports/ranges";
import { parseSummaryParams } from "@/lib/reports/summary-url";
import { createFormatter, displayPrefs } from "@/lib/format";
import { getContext } from "@/server/context";
import { getSummaryReport } from "@/server/reports";

export const metadata: Metadata = { title: "Summary report" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;
const LABELS = { project: "Project", client: "Client", user: "User", description: "Description" } as const;

export default async function Page({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await getContext();
  const fmt = createFormatter(displayPrefs(ctx.user));
  const zone = { now: new Date(), timeZone: fmt.timeZone, weekStartsOn: fmt.weekStartsOn };
  const params = parseSummaryParams(await searchParams, defaultRange(zone));
  const result = await getSummaryReport(params);
  if (!result.ok) throw new Error(`summary report: ${result.error}`);
  const report = result.value;

  return (
    <SummaryUpdatingProvider>
      <div className="flex flex-col gap-6">
        <SummaryFilters params={params} presets={summaryPresets(zone)} activePreset={matchPreset(params, zone)} />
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
          <SummaryTable report={report} groupLabel={LABELS[params.group]} subLabel={params.sub ? LABELS[params.sub] : null} />
        </SummaryResults>
        <p className="text-xs text-muted-foreground">A running timer isn&apos;t included until you stop it.</p>
      </div>
    </SummaryUpdatingProvider>
  );
}
