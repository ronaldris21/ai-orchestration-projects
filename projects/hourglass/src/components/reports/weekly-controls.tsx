"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useWeeklyParams } from "@/components/reports/report-navigation";
import { ActiveFilters, ReportFilters } from "@/components/reports/report-filters";
import { UpdatingIndicator } from "@/components/reports/summary-updating";
import { Button } from "@/components/ui/button";
import { DatePopover } from "@/components/ui/date-popover";
import { useFormat } from "@/lib/format/provider";
import type { ReportFilterOptions, ReportFilterState } from "@/lib/reports/filters";
import { isCivilDate } from "@/lib/reports/summary-url";
import { WEEKLY_GROUP_LABELS, WEEKLY_GROUPS } from "@/lib/reports/weekly-url";
import { addDays, startOfWeekDate, type WeekStart } from "@/lib/time";
import { cn } from "@/lib/utils";

type Props = { options: ReportFilterOptions; today: string; weekStartsOn: WeekStart; action: React.ReactNode };

/** The Weekly toolbar: the week, the filters and the export. */
export function WeeklyControls({ options, today, weekStartsOn, action }: Props) {
  const { params, go } = useWeeklyParams();
  const change = (filters: ReportFilterState) => go({ ...params, filters });

  return (
    <form aria-label="Report options" data-ux="page-toolbar" onSubmit={(e) => e.preventDefault()} className="relative flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <WeekPicker today={today} weekStartsOn={weekStartsOn} />
        <ReportFilters filters={params.filters} options={options} onChange={change} />
        {action}
      </div>
      <ActiveFilters filters={params.filters} options={options} onChange={change} />
      <UpdatingIndicator />
    </form>
  );
}

/** "Group by" project or user, and for a user report whether to list idle members: at the head of the grid they change. */
export function WeeklyGrouping({ canSeeTeam }: { canSeeTeam: boolean }) {
  const { params, go } = useWeeklyParams();
  return (
    <div className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2">
      {/* Only a caller who may filter by people (owner or admin) has other members to list. */}
      {canSeeTeam && params.group === "user" && (
        <label className="flex h-9 items-center gap-2 text-sm">
          <input type="checkbox" checked={params.idle} onChange={(e) => go({ ...params, idle: e.target.checked })} className="size-4 accent-primary" />
          Show members without time
        </label>
      )}
      <div className="flex items-center gap-2">
        <span aria-hidden className="text-xs text-muted-foreground">
          Group by
        </span>
        <div role="group" aria-label="Group by" className="flex gap-0.5 rounded-md bg-muted p-0.5">
          {WEEKLY_GROUPS.map((g) => (
            <Button
              key={g}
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

/** The date field, picking whole weeks, between the previous and the next week. */
function WeekPicker({ today, weekStartsOn }: Pick<Props, "today" | "weekStartsOn">) {
  const { params, go } = useWeeklyParams();
  const fmt = useFormat();
  const { from, to } = params;
  const [previous, next] = [addDays(from, -7), addDays(from, 7)];
  const thisWeek = startOfWeekDate(today, weekStartsOn);
  const shortcuts = [
    { id: thisWeek, name: "This week" },
    { id: addDays(thisWeek, -7), name: "Last week" },
  ];
  const show = (start: string) => go({ ...params, from: start, to: addDays(start, 6) });
  // Two text nodes, split before ", yyyy": the browser shapes each on its own, and the baselines have this split.
  const [last, year] = fmt.date(to, { year: true }).split(/(?=,)/);
  const range = `${fmt.date(from)} – ${last}`;

  return (
    <div role="group" aria-label="Week" className="flex w-full items-center justify-between gap-1 md:w-auto">
      <Button variant="outline" size="icon" className="size-9" aria-label="Previous week" disabled={!isCivilDate(previous)} onClick={() => show(previous)}>
        <ChevronLeft />
      </Button>
      <DatePopover
        selection={{ mode: "week", from, to }}
        today={today}
        weekStartsOn={weekStartsOn}
        label={
          <span data-testid="week-label" aria-live="polite" className="truncate">
            {range}
            {year}
          </span>
        }
        accessibleLabel={`${range}${year ?? ""}`}
        shortcuts={shortcuts}
        activeShortcut={shortcuts.find((s) => s.id === from)?.id ?? null}
        onShortcut={show}
        onPick={(day) => show(startOfWeekDate(day, weekStartsOn))}
        triggerClassName="h-9 flex-1 justify-center sm:min-w-52"
      />
      <Button variant="outline" size="icon" className="size-9" aria-label="Next week" disabled={!isCivilDate(next)} onClick={() => show(next)}>
        <ChevronRight />
      </Button>
    </div>
  );
}
