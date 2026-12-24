"use client";

import { useReportState } from "@/components/reports/report-state";
import { Label, NativeSelect } from "@/components/ui/input";
import { DIMENSION_LABELS, GROUPS, SUB_GROUPS, type Group, type SubGroup } from "@/lib/reports/summary-url";

/** "Group by" and "Then by", on the table they change. */
export function Grouping() {
  const { params, go } = useReportState();
  return (
    <div className="grid grid-cols-2 items-center gap-x-3 border-b px-3 py-2 sm:flex sm:gap-x-4 sm:px-4">
      <div className="flex min-w-0 items-center gap-2">
        <Label htmlFor="group-by" className="whitespace-nowrap">Group by</Label>
        <NativeSelect
          id="group-by"
          className="h-8 min-w-0 flex-1"
          value={params.group}
          onChange={(e) => {
            const group = e.target.value as Group;
            go({ ...params, group, sub: params.sub === group ? null : params.sub });
          }}
        >
          {GROUPS.map((g) => (
            <option key={g} value={g}>
              {DIMENSION_LABELS[g]}
            </option>
          ))}
        </NativeSelect>
      </div>
      <div className="flex min-w-0 items-center gap-2">
        <Label htmlFor="sub-group" className="whitespace-nowrap">Then by</Label>
        <NativeSelect id="sub-group" className="h-8 min-w-0 flex-1" value={params.sub ?? ""} onChange={(e) => go({ ...params, sub: (e.target.value || null) as SubGroup | null })}>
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
