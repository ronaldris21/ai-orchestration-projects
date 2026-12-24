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

// The narrow block, three lines and a fourth for the person: what it was and how long; the project; the rest.
const NARROW_ROW = "@max-[760px]:grid @max-[760px]:h-auto @max-[760px]:grid-cols-[minmax(0,1fr)_auto_auto] @max-[760px]:items-center @max-[760px]:gap-x-2 @max-[760px]:px-2 @max-[760px]:py-2";
const CELL = "@max-[760px]:min-w-0 @max-[760px]:p-0";
const AREA = {
  description: `${CELL} @max-[760px]:col-span-2 @max-[760px]:row-start-1`,
  duration: `${CELL} @max-[760px]:col-start-3 @max-[760px]:row-start-1`,
  project: `${CELL} @max-[760px]:col-span-2 @max-[760px]:row-start-2`,
  menu: `${CELL} @max-[760px]:col-start-3 @max-[760px]:row-start-2 @max-[760px]:justify-self-end`,
  time: `${CELL} @max-[760px]:col-start-1 @max-[760px]:row-start-3`,
  tags: `${CELL} @max-[760px]:col-start-2 @max-[760px]:row-start-3`,
  billable: `${CELL} @max-[760px]:col-start-3 @max-[760px]:row-start-3 @max-[760px]:justify-self-end`,
  user: `${CELL} @max-[760px]:col-span-3 @max-[760px]:row-start-4 @max-[760px]:text-xs @max-[760px]:text-muted-foreground`,
};

/** `userName` is null when the table has no User column: a member only ever sees their own time. */
type Props = { entry: EntryView; userName: string | null; now: Date; timeZone: string; actions: RowActions };

export const DetailedRow = memo(function DetailedRow({ entry, userName, now, timeZone, actions }: Props) {
  const editing = useEntryEditing(entry, actions);
  const fmt = useFormat();
  return (
    <>
      <TableRow role="row" data-testid="detailed-row" data-item-id={entry.id} className={NARROW_ROW}>
        <TableCell role="cell" className={cn("w-full pl-4", AREA.description)}>
          <div className="grid grid-cols-[minmax(10rem,1fr)] @max-[760px]:grid-cols-[minmax(0,1fr)]">
            <DescriptionField entry={entry} editing={editing} className="w-full truncate text-left" inputClassName="w-full" />
          </div>
        </TableCell>
        <TableCell role="cell" className={AREA.project}>
          <div className="w-60 @max-[760px]:w-full">
            <ProjectPicker variant="row" value={entry.project} onChange={(project: ProjectOption | null) => editing.pick({ project })} />
          </div>
        </TableCell>
        <TableCell role="cell" className={AREA.tags}>
          <div className="w-28">
            <TagPicker variant="row" value={entry.tags} onChange={(tags) => editing.pick({ tags })} />
          </div>
        </TableCell>
        {userName !== null && (
          <TableCell role="cell" data-testid="detailed-user" className={AREA.user}>
            <div className="max-w-28 truncate @max-[760px]:max-w-full" title={userName}>
              {userName}
            </div>
          </TableCell>
        )}
        <TableCell role="cell" className={AREA.billable}>
          <BillableMark billable={entry.billable} onToggle={editing.toggleBillable} />
        </TableCell>
        <TableCell role="cell" className={cn("py-1", AREA.time)}>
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
        <TableCell role="cell" className={cn("text-right", AREA.duration)}>
          <DurationField entry={entry} editing={editing} />
        </TableCell>
        <TableCell role="cell" className={AREA.menu}>
          <EntryMenu onDelete={() => actions.remove(entry)} />
        </TableCell>
      </TableRow>
      {(editing.ask || editing.error) && (
        <TableRow role="row" className="hover:bg-transparent @max-[760px]:block">
          <TableCell role="cell" className="px-4 whitespace-normal @max-[760px]:block" colSpan={userName === null ? 7 : 8}>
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
