"use client";

import { useReportState } from "@/components/reports/report-state";
import { Button } from "@/components/ui/button";
import { WEEKLY_GROUP_LABELS, WEEKLY_GROUPS, type WeeklyParams } from "@/lib/reports/weekly-url";
import { cn } from "@/lib/utils";

/** The grid's own controls: what its rows are, and whether people without time are listed. */
export function WeeklyGrouping({ canListIdle }: { canListIdle: boolean }) {
  const { params, go } = useReportState<WeeklyParams>();
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      {canListIdle && params.group === "user" && (
        <label className="flex h-9 items-center gap-2 text-sm">
          <input type="checkbox" checked={params.idle} onChange={(e) => go({ ...params, idle: e.target.checked } as WeeklyParams)} className="size-4 accent-primary" />
          Show members without time
        </label>
      )}
      <div className="flex items-center gap-2">
        <span aria-hidden className="text-sm font-medium">
          Group by
        </span>
        <div role="group" aria-label="Group by" className="flex h-9 items-center gap-0.5 rounded-md border border-input bg-card p-1">
          {WEEKLY_GROUPS.map((g) => (
            <Button
              key={g}
              type="button"
              variant="ghost"
              size="xs"
              aria-pressed={params.group === g}
              onClick={() => go({ ...params, group: g })}
              className={cn("h-full px-3 text-sm text-muted-foreground", params.group === g && "bg-accent text-accent-foreground ring-1 ring-input")}
            >
              {WEEKLY_GROUP_LABELS[g]}
            </Button>
          ))}
        </div>
      </div>
    </div>
  );
}
