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

/** `userName` is null when the table has no User column: a member only ever sees their own time. */
type Props = { entry: EntryView; userName: string | null; now: Date; timeZone: string; actions: RowActions };

/** A narrow entry: description and duration first, then project, then when it was, then tags and who. */
const STACKED = "@max-[960px]:grid @max-[960px]:h-auto @max-[960px]:grid-cols-[minmax(0,1fr)_auto] @max-[960px]:items-center @max-[960px]:gap-x-3 @max-[960px]:px-3 @max-[960px]:py-2";
const CELL = "@max-[960px]:min-w-0 @max-[960px]:p-0";

export const DetailedRow = memo(function DetailedRow({ entry, userName, now, timeZone, actions }: Props) {
  const editing = useEntryEditing(entry, actions);
  const fmt = useFormat();
  return (
    <>
      <TableRow data-testid="detailed-row" data-item-id={entry.id} className={STACKED}>
        <TableCell className={cn("w-full pl-4", CELL, "@max-[960px]:col-start-1 @max-[960px]:row-start-1")}>
          <div className="grid grid-cols-[minmax(10rem,1fr)] @max-[960px]:grid-cols-[minmax(0,1fr)]">
            <DescriptionField
              entry={entry}
              editing={editing}
              className="w-full truncate text-left @max-[960px]:font-medium @max-[960px]:[overflow-wrap:anywhere] @max-[960px]:whitespace-normal"
              inputClassName="w-full"
            />
          </div>
        </TableCell>
        <TableCell className={cn(CELL, "@max-[960px]:col-start-1 @max-[960px]:row-start-2")}>
          <div className="w-52 @max-[960px]:w-full">
            <ProjectPicker variant="row" value={entry.project} onChange={(project: ProjectOption | null) => editing.pick({ project })} />
          </div>
        </TableCell>
        <TableCell className={cn(CELL, "@max-[960px]:col-start-1 @max-[960px]:row-start-4")}>
          <div className="w-28 @max-[960px]:w-full">
            <TagPicker variant="row" value={entry.tags} onChange={(tags) => editing.pick({ tags })} />
          </div>
        </TableCell>
        {userName !== null && (
          <TableCell data-testid="detailed-user" className={cn(CELL, "@max-[960px]:col-start-2 @max-[960px]:row-start-4 @max-[960px]:justify-self-end @max-[960px]:text-xs @max-[960px]:text-muted-foreground")}>
            <div className="max-w-24 truncate" title={userName}>
              {userName}
            </div>
          </TableCell>
        )}
        <TableCell className={cn(CELL, "@max-[960px]:col-start-2 @max-[960px]:row-start-3 @max-[960px]:justify-self-end")}>
          <BillableMark billable={entry.billable} onToggle={editing.toggleBillable} />
        </TableCell>
        <TableCell className={cn("py-1", CELL, "@max-[960px]:col-start-1 @max-[960px]:row-start-3 @max-[960px]:justify-self-start")}>
          <TimesField
            entry={entry}
            timeZone={timeZone}
            actions={actions}
            below={
              <span data-testid="detailed-date" className="block text-left text-xs">
                {entryDate(entry.startedAt, now, fmt)}
              </span>
            }
          />
        </TableCell>
        <TableCell className={cn("text-right", CELL, "@max-[960px]:col-start-2 @max-[960px]:row-start-1 @max-[960px]:justify-self-end")}>
          <DurationField entry={entry} editing={editing} />
        </TableCell>
        <TableCell className={cn(CELL, "@max-[960px]:col-start-2 @max-[960px]:row-start-2 @max-[960px]:justify-self-end")}>
          <EntryMenu onDelete={() => actions.remove(entry)} />
        </TableCell>
      </TableRow>
      {(editing.ask || editing.error) && (
        <TableRow className="hover:bg-transparent @max-[960px]:block">
          <TableCell colSpan={userName === null ? 7 : 8} className="px-4 whitespace-normal @max-[960px]:block">
            {/* The cell is as wide as the table, which can scroll sideways: the notice stays in view and narrower than the screen. */}
            <div className="sticky left-4 w-[min(28rem,calc(100vw-4rem))]">
              <EntryNotices editing={editing} />
            </div>
          </TableCell>
        </TableRow>
      )}
    </>
  );
});
