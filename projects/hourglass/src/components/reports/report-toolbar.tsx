"use client";

import { ReportFilters } from "@/components/reports/report-filters";
import { useReportState } from "@/components/reports/report-state";
import { NO_FILTERS, type ReportFilterOptions } from "@/lib/reports/filters";

type Props = {
  options: ReportFilterOptions;
  /** The date control. */
  date: React.ReactNode;
  /** Sits at the end of the filter row. */
  action?: React.ReactNode;
};

/** A report's controls above its data: the date, then the filters. Each change writes the new state into the URL. */
export function ReportToolbar({ options, date, action }: Props) {
  const { params, go } = useReportState();
  return (
    <form aria-label="Report options" data-testid="summary-filters" data-ux="page-toolbar" onSubmit={(e) => e.preventDefault()} className="flex flex-col gap-3">
      {date}
      <ReportFilters filters={params.filters ?? NO_FILTERS} options={options} onChange={(filters) => go({ ...params, filters })} action={action} />
    </form>
  );
}
