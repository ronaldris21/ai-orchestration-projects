import { memo } from "react";
import { formatDuration } from "@/lib/time";
import { timeRange } from "./entry-labels";

/** What the list needs of a finished time entry. */
export type EntryView = {
  id: string;
  description: string;
  billable: boolean;
  startedAt: Date;
  endedAt: Date;
  durationSeconds: number;
};

/** One finished entry. Columns: description · project (CLK-14) · billable · start–end · duration · actions (CLK-9). */
export const EntryRow = memo(function EntryRow({ entry, timeZone }: { entry: EntryView; timeZone: string }) {
  const range = timeRange(entry.startedAt, entry.endedAt, timeZone);
  return (
    <li
      data-testid="entry-row"
      className="grid grid-cols-[1rem_minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 px-4 py-3 text-sm sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_1.5rem_11rem_5.5rem]"
    >
      <span className="col-span-3 truncate sm:col-span-1">
        {entry.description || <span className="text-muted-foreground">(no description)</span>}
      </span>
      <span data-slot="project" className="hidden sm:block" />
      <span
        aria-label={entry.billable ? "Billable" : undefined}
        className={entry.billable ? "text-center font-semibold text-primary" : "text-center"}
      >
        {entry.billable ? "$" : null}
      </span>
      <span className="whitespace-nowrap text-muted-foreground tabular-nums sm:text-right">
        {range.text}
        {range.extraDays > 0 && <sup className="ml-0.5 text-xs font-medium text-primary">+{range.extraDays}</sup>}
      </span>
      <span data-testid="entry-duration" className="text-right font-semibold tabular-nums">
        {formatDuration(entry.durationSeconds, "full")}
      </span>
    </li>
  );
});
