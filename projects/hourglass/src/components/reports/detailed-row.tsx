"use client";

import { memo } from "react";
import { entryDate } from "@/components/tracker/entry-labels";
import { EntryMenu } from "@/components/tracker/entry-menu";
import { BillableMark, DescriptionField, DurationField, EntryNotices, TimesField, useEntryEditing, type EntryView } from "@/components/tracker/entry-row";
import type { ProjectOption } from "@/components/tracker/picker-types";
import { ProjectPicker } from "@/components/tracker/project-picker";
import { TagPicker } from "@/components/tracker/tag-picker";
import type { RowActions } from "@/components/tracker/use-entry-actions";
import { TableCell, TableRow } from "@/components/ui/table";
import { useFormat } from "@/lib/format/provider";
import { cn } from "@/lib/utils";

// Stacked, the cells wrap in the order they are written, so Tab goes as the row reads: the description; then the
// project and tags; then billable, the time (with the date and the user), the duration and the menu.
const ROW = "flex h-auto flex-wrap items-center gap-x-1 px-2 py-1 @[900px]:table-row @[900px]:h-11 @[900px]:p-0";
const CELL = "block px-0.5 py-0 @[900px]:table-cell @[900px]:p-2";

/** The entry's date; a stacked row has no User column, so the person follows it. */
function DateLine({ date, userName }: { date: string; userName: string | null }) {
  return (
    <span className="flex max-w-full text-left text-xs @[900px]:max-w-56">
      <span data-testid="detailed-date" className="shrink-0">
        {date}
      </span>
      {userName !== null && <span className="truncate whitespace-pre @[900px]:hidden"> · {userName}</span>}
    </span>
  );
}

/** `userName` is null when the table has no User column: a member only ever sees their own time. */
type Props = { entry: EntryView; userName: string | null; now: Date; timeZone: string; actions: RowActions };

export const DetailedRow = memo(function DetailedRow({ entry, userName, now, timeZone, actions }: Props) {
  const editing = useEntryEditing(entry, actions);
  const fmt = useFormat();
  return (
    <>
      <TableRow data-testid="detailed-row" data-item-id={entry.id} className={ROW}>
        <TableCell className={cn(CELL, "min-w-0 basis-full @[900px]:w-full @[900px]:pl-4")}>
          <div className="grid grid-cols-[minmax(0,1fr)] @[900px]:grid-cols-[minmax(10rem,1fr)]">
            <DescriptionField entry={entry} editing={editing} className="w-full truncate text-left" inputClassName="w-full" />
          </div>
        </TableCell>
        <TableCell className={cn(CELL, "min-w-0 flex-1")}>
          <div className="@[900px]:w-60">
            <ProjectPicker variant="row" value={entry.project} onChange={(project: ProjectOption | null) => editing.pick({ project })} />
          </div>
        </TableCell>
        <TableCell className={cn(CELL, "max-w-2/5 min-w-0")}>
          <div className="@[900px]:w-28">
            <TagPicker variant="row" value={entry.tags} onChange={(tags) => editing.pick({ tags })} />
          </div>
        </TableCell>
        {userName !== null && (
          <TableCell data-testid="detailed-user" className={cn(CELL, "hidden min-w-0")}>
            <div className="truncate @[900px]:max-w-28" title={userName}>
              {userName}
            </div>
          </TableCell>
        )}
        {/* Stacked, this ends the line of the project and tags; the table doesn't have it. */}
        <TableCell aria-hidden className="basis-full p-0 @[900px]:hidden" />
        <TableCell className={CELL}>
          <BillableMark billable={entry.billable} onToggle={editing.toggleBillable} />
        </TableCell>
        <TableCell className={cn(CELL, "min-w-0 flex-1 @[900px]:py-1 [&_button]:text-left @max-[900px]:[&_button]:max-w-full @max-[900px]:[&_button>span]:min-w-0")}>
          <TimesField
            entry={entry}
            timeZone={timeZone}
            actions={actions}
            below={<DateLine date={entryDate(entry.startedAt, now, fmt)} userName={userName} />}
          />
        </TableCell>
        <TableCell className={cn(CELL, "text-right")}>
          <DurationField entry={entry} editing={editing} />
        </TableCell>
        <TableCell className={CELL}>
          <EntryMenu onDelete={() => actions.remove(entry)} />
        </TableCell>
      </TableRow>
      {(editing.ask || editing.error) && (
        <TableRow className="block hover:bg-transparent @[900px]:table-row">
          <TableCell colSpan={userName === null ? 7 : 8} className="block px-4 whitespace-normal @[900px]:table-cell">
            {/* The cell is as wide as the table, which scrolls sideways: the notice stays in view and narrower than the screen. */}
            <div className="sticky left-4 w-[min(28rem,calc(100vw-4rem))]">
              <EntryNotices editing={editing} />
            </div>
          </TableCell>
        </TableRow>
      )}
    </>
  );
});
