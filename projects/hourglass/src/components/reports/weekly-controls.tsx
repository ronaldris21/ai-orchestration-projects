"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { DateField } from "@/components/date-field/date-field";
import { ActiveFilters, ReportFilters } from "@/components/reports/report-filters";
import { useWeeklyState } from "@/components/reports/report-state";
import { UpdatingIndicator } from "@/components/reports/summary-updating";
import { Button } from "@/components/ui/button";
import { useFormat } from "@/lib/format/provider";
import type { ReportFilterOptions, ReportFilterState } from "@/lib/reports/filters";
import { isCivilDate } from "@/lib/reports/summary-url";
import { WEEKLY_GROUP_LABELS, WEEKLY_GROUPS } from "@/lib/reports/weekly-url";
import { addDays, startOfWeekDate } from "@/lib/time";
import { cn } from "@/lib/utils";

type Props = { options: ReportFilterOptions; today: string; action: React.ReactNode };

/** The Weekly toolbar: the week, the filters and the export. */
export function WeeklyControls({ options, today, action }: Props) {
  const { params, go } = useWeeklyState();
  const change = (filters: ReportFilterState) => go({ ...params, filters });

  return (
    <form aria-label="Report options" data-ux="page-toolbar" onSubmit={(e) => e.preventDefault()} className="relative flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <WeekPicker from={params.from} to={params.to} today={today} onChange={(from) => go({ ...params, from, to: addDays(from, 6) })} />
        <ReportFilters filters={params.filters} options={options} onChange={change} />
        {action}
      </div>
      <ActiveFilters filters={params.filters} options={options} onChange={change} />
      <UpdatingIndicator />
    </form>
  );
}

/** How the grid's rows are cut, at the head of the grid. `canListPeople` is true for an owner or admin. */
export function WeeklyGrouping({ canListPeople }: { canListPeople: boolean }) {
  const { params, go } = useWeeklyState();
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {canListPeople && params.group === "user" && (
        <label className="flex h-8 items-center gap-2 text-sm">
          <input type="checkbox" checked={params.idle} onChange={(e) => go({ ...params, idle: e.target.checked })} className="size-6 accent-primary" />
          Show members without time
        </label>
      )}
      <div className="flex items-center gap-2">
        <span aria-hidden className="text-sm font-medium">
          Group by
        </span>
        <div role="group" aria-label="Group by" className="flex gap-0.5 rounded-md bg-muted p-0.5">
          {WEEKLY_GROUPS.map((g) => (
            <Button
              key={g}
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={params.group === g}
              onClick={() => go({ ...params, group: g })}
              className={cn("text-muted-foreground hover:bg-card", params.group === g && "bg-card text-foreground shadow-xs")}
            >
              {WEEKLY_GROUP_LABELS[g]}
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The app's date field picking a whole week, between the previous and next buttons. */
function WeekPicker({ from, to, today, onChange }: { from: string; to: string; today: string; onChange: (from: string) => void }) {
  const fmt = useFormat();
  const [previous, next] = [addDays(from, -7), addDays(from, 7)];
  const label = `${fmt.date(from)} – ${fmt.date(to, { year: true })}`;
  const weekOf = (day: string) => startOfWeekDate(day, fmt.weekStartsOn);
  const preset = (name: string, start: string) => ({ label: name, active: start === from, onSelect: () => onChange(start) });
  return (
    <div role="group" aria-label="Week" className="flex w-full items-center gap-1 md:w-auto">
      <Button type="button" variant="outline" size="icon" className="size-9" aria-label="Previous week" disabled={!isCivilDate(previous)} onClick={() => onChange(previous)}>
        <ChevronLeft />
      </Button>
      <DateField
        label={label}
        name={`Date range: ${label}`}
        labelTestId="week-label"
        today={today}
        weekStartsOn={fmt.weekStartsOn}
        from={from}
        to={to}
        mode="week"
        presets={[preset("This week", weekOf(today)), preset("Last week", addDays(weekOf(today), -7))]}
        onPick={(day) => onChange(weekOf(day))}
        className="min-w-0 flex-1 md:w-50 md:flex-none"
      />
      <Button type="button" variant="outline" size="icon" className="size-9" aria-label="Next week" disabled={!isCivilDate(next)} onClick={() => onChange(next)}>
        <ChevronRight />
      </Button>
    </div>
  );
}
