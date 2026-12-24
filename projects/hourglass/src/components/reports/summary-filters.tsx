"use client";

import { useSummaryParams } from "@/components/reports/report-navigation";
import { ActiveFilters, ReportFilters } from "@/components/reports/report-filters";
import { UpdatingIndicator } from "@/components/reports/summary-updating";
import { DatePopover } from "@/components/ui/date-popover";
import { useFormat } from "@/lib/format/provider";
import { NO_FILTERS, type ReportFilterOptions, type ReportFilterState } from "@/lib/reports/filters";
import type { SummaryPreset } from "@/lib/reports/ranges";
import type { WeekStart } from "@/lib/time";

type Props = {
  options: ReportFilterOptions;
  presets: SummaryPreset[];
  today: string;
  weekStartsOn: WeekStart;
  /** Sits at the end of the toolbar. */
  action?: React.ReactNode;
};

/** The Summary and Detailed toolbar: the date field, the filters and the export. Each change writes the URL, and the
 * server renders the report from it. */
export function SummaryFilters({ action, ...date }: Props) {
  const { params, go } = useSummaryParams();
  const filters = params.filters ?? NO_FILTERS;
  const change = (next: ReportFilterState) => go({ ...params, filters: next });

  return (
    <form aria-label="Report options" data-testid="summary-filters" data-ux="page-toolbar" onSubmit={(e) => e.preventDefault()} className="relative flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <ReportDateField {...date} />
        <ReportFilters filters={filters} options={date.options} onChange={change} />
        {action}
      </div>
      <ActiveFilters filters={filters} options={date.options} onChange={change} />
      <UpdatingIndicator />
    </form>
  );
}

function ReportDateField({ presets, today, weekStartsOn }: Omit<Props, "action">) {
  const { params, go } = useSummaryParams();
  const fmt = useFormat();
  const active = presets.find((p) => p.from === params.from && p.to === params.to);
  // A range that crosses New Year says both years.
  const first = fmt.date(params.from, { year: params.from.slice(0, 4) !== params.to.slice(0, 4) });
  const dates = params.from === params.to ? fmt.date(params.from, { year: true }) : `${first} – ${fmt.date(params.to, { year: true })}`;
  const label = active?.label ?? dates;

  return (
    <DatePopover
      selection={{ mode: "range", from: params.from, to: params.to }}
      today={today}
      weekStartsOn={weekStartsOn}
      label={<span className="truncate">{label}</span>}
      accessibleLabel={label}
      shortcuts={presets.map((p) => ({ id: p.name, name: p.label }))}
      activeShortcut={active?.name ?? null}
      onShortcut={(id) => {
        const picked = presets.find((p) => p.name === id)!;
        go({ ...params, from: picked.from, to: picked.to });
      }}
      onPick={(from, to) => go({ ...params, from, to })}
      triggerClassName="h-9 max-md:basis-full max-md:justify-start"
    />
  );
}
