"use client";

import { useSummaryParams } from "@/components/reports/report-navigation";
import { Label, NativeSelect } from "@/components/ui/input";
import { DIMENSION_LABELS, GROUPS, SUB_GROUPS, type Group, type SubGroup } from "@/lib/reports/summary-url";

/** "Group by" and "Then by", at the head of the table they change. */
export function GroupingControls() {
  const { params, go } = useSummaryParams();
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b px-3 py-2 sm:px-4">
      <div className="flex items-center gap-2">
        <Label htmlFor="group-by" className="text-xs whitespace-nowrap text-muted-foreground">
          Group by
        </Label>
        <NativeSelect
          id="group-by"
          value={params.group}
          onChange={(e) => {
            const group = e.target.value as Group;
            go({ ...params, group, sub: params.sub === group ? null : params.sub });
          }}
          className="h-8"
        >
          {GROUPS.map((g) => (
            <option key={g} value={g}>
              {DIMENSION_LABELS[g]}
            </option>
          ))}
        </NativeSelect>
      </div>
      <div className="flex items-center gap-2">
        <Label htmlFor="sub-group" className="text-xs whitespace-nowrap text-muted-foreground">
          Then by
        </Label>
        <NativeSelect id="sub-group" value={params.sub ?? ""} onChange={(e) => go({ ...params, sub: (e.target.value || null) as SubGroup | null })} className="h-8">
          <option value="">None</option>
          {SUB_GROUPS.filter((g) => g !== params.group).map((g) => (
            <option key={g} value={g}>
              {DIMENSION_LABELS[g]}
            </option>
          ))}
        </NativeSelect>
      </div>
    </div>
  );
}
