"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { ReportFilters } from "@/components/reports/report-filters";
import { useSummaryNavigation } from "@/components/reports/summary-filters";
import { UpdatingIndicator } from "@/components/reports/summary-updating";
import { Button } from "@/components/ui/button";
import { useFormat } from "@/lib/format/provider";
import type { ReportFilterOptions } from "@/lib/reports/filters";
import { isCivilDate } from "@/lib/reports/summary-url";
import { serializeWeeklyParams, WEEKLY_GROUP_LABELS, WEEKLY_GROUPS, type WeeklyGroup, type WeeklyParams } from "@/lib/reports/weekly-url";
import { addDays } from "@/lib/time";
import { cn } from "@/lib/utils";

type Props = { params: WeeklyParams; options: ReportFilterOptions; action: React.ReactNode };

export function WeeklyControls({ params: served, options, action }: Props) {
  const { params, go } = useSummaryNavigation(served, serializeWeeklyParams);
  // Only a caller who may filter by people (owner or admin) has other members to list.
  const canListMembers = options.team !== null && params.group === "user";

  return (
    <form aria-label="Report options" data-ux="page-toolbar" onSubmit={(e) => e.preventDefault()} className="relative flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
        <GroupToggle group={params.group} onChange={(group) => go({ ...params, group })} />
        {canListMembers && (
          <label className="flex h-9 items-center gap-2 text-sm">
            <input type="checkbox" checked={params.idle} onChange={(e) => go({ ...params, idle: e.target.checked })} className="size-4 accent-primary" />
            Show members without time
          </label>
        )}
        <WeekPicker from={params.from} to={params.to} onChange={(from) => go({ ...params, from, to: addDays(from, 6) })} />
      </div>
      <ReportFilters filters={params.filters} options={options} onChange={(filters) => go({ ...params, filters })} action={action} />
      <UpdatingIndicator />
    </form>
  );
}

function GroupToggle({ group, onChange }: { group: WeeklyGroup; onChange: (group: WeeklyGroup) => void }) {
  return (
    <div className="flex items-center gap-2">
      <span aria-hidden className="text-sm font-medium">
        Group by
      </span>
      <div role="group" aria-label="Group by" className="flex gap-0.5 rounded-md bg-muted p-0.5">
        {WEEKLY_GROUPS.map((g) => (
          <Button
            key={g}
            variant="ghost"
            size="sm"
            aria-pressed={group === g}
            onClick={() => onChange(g)}
            className={cn("text-muted-foreground hover:bg-card", group === g && "bg-card text-foreground shadow-xs")}
          >
            {WEEKLY_GROUP_LABELS[g]}
          </Button>
        ))}
      </div>
    </div>
  );
}

function WeekPicker({ from, to, onChange }: { from: string; to: string; onChange: (from: string) => void }) {
  const fmt = useFormat();
  const [previous, next] = [addDays(from, -7), addDays(from, 7)];
  // Two text nodes, split before ", yyyy": the browser shapes each on its own, and the baselines have this split.
  const [last, year] = fmt.date(to, { year: true }).split(/(?=,)/);
  return (
    <div role="group" aria-label="Week" className="flex w-full items-center justify-between gap-1 lg:ml-auto lg:w-auto">
      <Button variant="outline" size="icon" className="size-9" aria-label="Previous week" disabled={!isCivilDate(previous)} onClick={() => onChange(previous)}>
        <ChevronLeft />
      </Button>
      <span data-testid="week-label" aria-live="polite" className="min-w-48 text-center text-sm font-medium tabular-nums">
        {`${fmt.date(from)} – ${last}`}
        {year}
      </span>
      <Button variant="outline" size="icon" className="size-9" aria-label="Next week" disabled={!isCivilDate(next)} onClick={() => onChange(next)}>
        <ChevronRight />
      </Button>
    </div>
  );
}
