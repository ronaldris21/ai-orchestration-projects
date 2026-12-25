"use client";

import { WeekField } from "@/components/dates/week-field";
import { ReportFilters } from "@/components/reports/report-filters";
import { useWeeklyNav } from "@/components/reports/report-nav";
import { UpdatingIndicator } from "@/components/reports/summary-updating";
import { Button } from "@/components/ui/button";
import { useFormat } from "@/lib/format/provider";
import type { ReportFilterOptions } from "@/lib/reports/filters";
import { WEEKLY_GROUP_LABELS, WEEKLY_GROUPS } from "@/lib/reports/weekly-url";
import { addDays } from "@/lib/time";
import { cn } from "@/lib/utils";

type Props = { options: ReportFilterOptions; today: string; action: React.ReactNode };

export function WeeklyControls({ options, today, action }: Props) {
  const { params, go } = useWeeklyNav();
  const fmt = useFormat();
  const { from, to } = params;
  const week = `${fmt.date(from)} – ${fmt.date(to, { year: true })}`;
  return (
    <form aria-label="Report options" onSubmit={(e) => e.preventDefault()} className="relative flex flex-wrap items-center gap-2">
      <WeekField from={from} today={today} label={week} nav={{ go: (first) => go({ ...params, from: first, to: addDays(first, 6) }) }} />
      <ReportFilters filters={params.filters} options={options} onChange={(filters) => go({ ...params, filters })} action={action} />
      <UpdatingIndicator />
    </form>
  );
}

/** What the grid's rows are, kept with the grid. */
export function WeeklyGrouping({ canListTeam }: { canListTeam: boolean }) {
  const { params, go } = useWeeklyNav();
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
      <div className="flex items-center gap-2">
        <span aria-hidden className="text-sm text-muted-foreground">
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
              className={cn("h-7 text-muted-foreground hover:bg-card", params.group === g && "bg-card text-foreground shadow-xs")}
            >
              {WEEKLY_GROUP_LABELS[g]}
            </Button>
          ))}
        </div>
      </div>
      {/* Only a caller who may filter by people (owner or admin) has other members to list. */}
      {canListTeam && params.group === "user" && (
        <label className="flex h-8 items-center gap-2 text-sm">
          <input type="checkbox" checked={params.idle} onChange={(e) => go({ ...params, idle: e.target.checked })} className="size-6 accent-primary" />
          Show members without time
        </label>
      )}
    </div>
  );
}
