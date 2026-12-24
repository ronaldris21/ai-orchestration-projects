"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useState } from "react";
import { DatePicker } from "@/components/dates/date-picker";
import { ReportFilters } from "@/components/reports/report-filters";
import { useReportState, useWeeklyState } from "@/components/reports/report-state";
import { UpdatingIndicator } from "@/components/reports/summary-updating";
import { Button } from "@/components/ui/button";
import { between, weekOf } from "@/lib/reports/date-range";
import { useFormat } from "@/lib/format/provider";
import { NO_FILTERS, type ReportFilterOptions, type ReportFilterState } from "@/lib/reports/filters";
import type { SummaryPreset } from "@/lib/reports/ranges";
import { isCivilDate } from "@/lib/reports/summary-url";
import { addDays } from "@/lib/time";

type Props = { options: ReportFilterOptions; presets: SummaryPreset[]; today: string };

/** The controls above a report: everything that narrows what it counts, on one row. */
function Toolbar({ children, filters, options, onFilters, testId }: { children: React.ReactNode; filters: ReportFilterState; options: ReportFilterOptions; onFilters: (next: ReportFilterState) => void; testId?: string }) {
  return (
    <form aria-label="Report options" data-testid={testId} data-ux="page-toolbar" onSubmit={(e) => e.preventDefault()} className="relative flex flex-wrap items-center gap-2">
      {children}
      <ReportFilters filters={filters} options={options} onChange={onFilters} />
      <UpdatingIndicator />
    </form>
  );
}

/** Summary and Detailed: a preset or any first and last day, then the filters. */
export function ReportToolbar({ options, presets, today }: Props) {
  const { params, go } = useReportState();
  return (
    <Toolbar testId="summary-filters" filters={params.filters ?? NO_FILTERS} options={options} onFilters={(filters) => go({ ...params, filters })}>
      <RangeField presets={presets} today={today} />
    </Toolbar>
  );
}

function RangeField({ presets, today }: { presets: SummaryPreset[]; today: string }) {
  const { params, go } = useReportState();
  const fmt = useFormat();
  const [first, setFirst] = useState<string | null>(null);
  const { from, to } = params;
  const preset = presets.find((p) => p.from === from && p.to === to);
  const dates = from === to ? fmt.date(from, { year: true }) : `${fmt.date(from, { year: from.slice(0, 4) !== to.slice(0, 4) })} – ${fmt.date(to, { year: true })}`;

  return (
    <DatePicker
      label={preset?.label ?? dates}
      textTestId="report-range"
      className="min-w-0 flex-1 md:w-72 md:flex-none"
      anchor={to}
      today={today}
      weekStartsOn={fmt.weekStartsOn}
      weekly={false}
      selected={(day) => (first ? day === first : day >= from && day <= to)}
      presets={presets.map((p) => ({ label: p.label, current: p.name === preset?.name, pick: () => go({ ...params, from: p.from, to: p.to }) }))}
      onDay={(day) => {
        if (!first) {
          setFirst(day);
          return false;
        }
        setFirst(null);
        go({ ...params, ...between(first, day) });
        return true;
      }}
      hint={first ? "Now pick the last day." : "Pick a first and a last day."}
      onClose={() => setFirst(null)}
    />
  );
}

/** Weekly: the same date field picking a whole week, with the weeks either side one press away. */
export function WeeklyToolbar({ options, today }: { options: ReportFilterOptions; today: string }) {
  const { params, go } = useWeeklyState();
  return (
    <Toolbar filters={params.filters} options={options} onFilters={(filters) => go({ ...params, filters })}>
      <WeekField today={today} />
    </Toolbar>
  );
}

function WeekField({ today }: { today: string }) {
  const { params, go } = useWeeklyState();
  const fmt = useFormat();
  const { from, to } = params;
  const [previous, next] = [addDays(from, -7), addDays(from, 7)];
  const show = (day: string) => go({ ...params, ...weekOf(day, fmt.weekStartsOn) });

  return (
    <div role="group" aria-label="Week" className="flex w-full items-center gap-1 lg:w-auto">
      <Button variant="outline" size="icon" className="size-9" aria-label="Previous week" disabled={!isCivilDate(previous)} onClick={() => go({ ...params, from: previous, to: addDays(previous, 6) })}>
        <ChevronLeft />
      </Button>
      <DatePicker
        label={`${fmt.date(from)} – ${fmt.date(to, { year: true })}`}
        textTestId="week-label"
        className="min-w-0 flex-1 lg:w-60 lg:flex-none"
        anchor={from}
        today={today}
        weekStartsOn={fmt.weekStartsOn}
        weekly
        selected={(day) => day >= from && day <= to}
        presets={[
          { label: "This week", day: today },
          { label: "Last week", day: addDays(today, -7) },
        ].map(({ label, day }) => ({ label, current: weekOf(day, fmt.weekStartsOn).from === from, pick: () => show(day) }))}
        onDay={(day) => {
          show(day);
          return true;
        }}
      />
      <Button variant="outline" size="icon" className="size-9" aria-label="Next week" disabled={!isCivilDate(next)} onClick={() => go({ ...params, from: next, to: addDays(next, 6) })}>
        <ChevronRight />
      </Button>
    </div>
  );
}
