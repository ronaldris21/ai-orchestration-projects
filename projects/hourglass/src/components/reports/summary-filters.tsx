"use client";

import { ReportDateField } from "@/components/reports/report-date-field";
import { ActiveFilters, ReportFilters } from "@/components/reports/report-filters";
import { useSummaryState } from "@/components/reports/report-state";
import { UpdatingIndicator } from "@/components/reports/summary-updating";
import { NO_FILTERS, type ReportFilterOptions } from "@/lib/reports/filters";
import type { SummaryPreset } from "@/lib/reports/ranges";

type Props = {
  options: ReportFilterOptions;
  presets: SummaryPreset[];
  today: string;
  /** Sits at the end of the toolbar. */
  action?: React.ReactNode;
};

/** The Summary and Detailed toolbar. Each change writes the new state into the URL, and the server renders from it. */
export function SummaryFilters({ options, presets, today, action }: Props) {
  const { params, go } = useSummaryState();
  const filters = params.filters ?? NO_FILTERS;
  const change = (next: typeof filters) => go({ ...params, filters: next });

  return (
    <form aria-label="Report options" data-testid="summary-filters" data-ux="page-toolbar" onSubmit={(e) => e.preventDefault()} className="relative flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <ReportDateField range={params} presets={presets} today={today} onChange={(range) => go({ ...params, ...range })} />
        <ReportFilters filters={filters} options={options} onChange={change} />
        {action}
      </div>
      <ActiveFilters filters={filters} options={options} onChange={change} />
      <UpdatingIndicator />
    </form>
  );
}
