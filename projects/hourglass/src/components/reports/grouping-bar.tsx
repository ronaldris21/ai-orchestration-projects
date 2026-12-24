"use client";

import { useReportState, useWeeklyState } from "@/components/reports/report-state";
import { Button } from "@/components/ui/button";
import { Label, NativeSelect } from "@/components/ui/input";
import { DIMENSION_LABELS, GROUPS, SUB_GROUPS, type Group, type SubGroup } from "@/lib/reports/summary-url";
import { WEEKLY_GROUP_LABELS, WEEKLY_GROUPS } from "@/lib/reports/weekly-url";
import { cn } from "@/lib/utils";

/** "Group by" and "Then by", on the table they change. */
export function GroupingBar() {
  const { params, go } = useReportState();
  return (
    <div className="flex h-13 items-center gap-x-4 border-b px-3 sm:px-4">
      <Label htmlFor="group-by" className="shrink-0 text-muted-foreground max-sm:sr-only">
        Group by
      </Label>
      <NativeSelect
        id="group-by"
        value={params.group}
        onChange={(e) => {
          const group = e.target.value as Group;
          go({ ...params, group, sub: params.sub === group ? null : params.sub });
        }}
        className="min-w-0 max-sm:flex-1"
      >
        {GROUPS.map((g) => (
          <option key={g} value={g}>
            {DIMENSION_LABELS[g]}
          </option>
        ))}
      </NativeSelect>
      <Label htmlFor="sub-group" className="shrink-0 text-muted-foreground">
        Then by
      </Label>
      <NativeSelect id="sub-group" value={params.sub ?? ""} onChange={(e) => go({ ...params, sub: (e.target.value || null) as SubGroup | null })} className="min-w-0 max-sm:flex-1">
        <option value="">None</option>
        {SUB_GROUPS.filter((g) => g !== params.group).map((g) => (
          <option key={g} value={g}>
            {DIMENSION_LABELS[g]}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

/** Weekly's rows: by project or by person, and whether people without time are listed. */
export function WeeklyGrouping({ canFilterPeople }: { canFilterPeople: boolean }) {
  const { params, go } = useWeeklyState();
  return (
    <>
      <div className="flex items-center gap-2">
        <span aria-hidden className="text-sm text-muted-foreground max-sm:sr-only">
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
      {/* Only a caller who may filter by people (owner or admin) has other members to list. */}
      {canFilterPeople && params.group === "user" && (
        <label className="flex h-9 items-center gap-2 text-sm">
          <input type="checkbox" checked={params.idle} onChange={(e) => go({ ...params, idle: e.target.checked })} className="size-4 accent-primary" />
          Show members without time
        </label>
      )}
    </>
  );
}
