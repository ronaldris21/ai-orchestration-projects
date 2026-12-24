"use client";

import { RangeField } from "@/components/reports/range-field";
import { ReportFilters } from "@/components/reports/report-filters";
import { useSummaryNav } from "@/components/reports/report-nav";
import { UpdatingIndicator } from "@/components/reports/summary-updating";
import { NO_FILTERS, type ReportFilterOptions } from "@/lib/reports/filters";
import type { SummaryPreset } from "@/lib/reports/ranges";

type Props = { options: ReportFilterOptions; presets: SummaryPreset[]; today: string; action: React.ReactNode };

/** Summary's and Detailed's controls on one row. Each change writes the new state into the URL, and the server renders the report from it. */
export function SummaryFilters({ options, presets, today, action }: Props) {
  const { params, go } = useSummaryNav();
  return (
    <form aria-label="Report options" data-testid="summary-filters" data-ux="page-toolbar" onSubmit={(e) => e.preventDefault()} className="relative flex flex-wrap items-center gap-2">
      <RangeField presets={presets} today={today} />
      <ReportFilters filters={params.filters ?? NO_FILTERS} options={options} onChange={(filters) => go({ ...params, filters })} action={action} />
      <UpdatingIndicator />
    </form>
  );
}
