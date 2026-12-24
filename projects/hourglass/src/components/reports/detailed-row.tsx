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

/** `userName` is null when the table has no User column: a member only ever sees their own time. */
type Props = { entry: EntryView; userName: string | null; now: Date; timeZone: string; actions: RowActions };

export const DetailedRow = memo(function DetailedRow({ entry, userName, now, timeZone, actions }: Props) {
  const editing = useEntryEditing(entry, actions);
  const fmt = useFormat();
  return (
    <>
      <TableRow
        data-testid="detailed-row"
        data-item-id={entry.id}
        className="@max-3xl:grid @max-3xl:h-auto @max-3xl:grid-cols-[auto_minmax(0,1fr)_auto] @max-3xl:items-center @max-3xl:gap-x-2 @max-3xl:px-2 @max-3xl:py-2 @max-3xl:[&>td]:p-1"
      >
        <TableCell className="w-full pl-4 @max-3xl:col-span-2 @max-3xl:row-start-1 @max-3xl:min-w-0">
          <div className="grid grid-cols-[minmax(10rem,1fr)] @max-3xl:grid-cols-[minmax(0,1fr)]">
            <DescriptionField entry={entry} editing={editing} className="w-full truncate text-left" inputClassName="w-full" />
          </div>
        </TableCell>
        <TableCell className="@max-3xl:col-span-2 @max-3xl:row-start-2 @max-3xl:min-w-0">
          <div className="w-60 @max-3xl:w-full">
            <ProjectPicker variant="row" value={entry.project} onChange={(project: ProjectOption | null) => editing.pick({ project })} />
          </div>
        </TableCell>
        <TableCell className="@max-3xl:col-span-2 @max-3xl:col-start-1 @max-3xl:row-start-4 @max-3xl:min-w-0">
          <div className="w-28 @max-3xl:w-full">
            <TagPicker variant="row" value={entry.tags} onChange={(tags) => editing.pick({ tags })} />
          </div>
        </TableCell>
        {userName !== null && (
          <TableCell data-testid="detailed-user" className="@max-3xl:col-start-3 @max-3xl:row-start-4 @max-3xl:justify-self-end">
            <div className="max-w-28 truncate" title={userName}>
              {userName}
            </div>
          </TableCell>
        )}
        <TableCell className="@max-3xl:col-start-1 @max-3xl:row-start-3">
          <BillableMark billable={entry.billable} onToggle={editing.toggleBillable} />
        </TableCell>
        <TableCell className="py-1 @max-3xl:col-start-2 @max-3xl:row-start-3 @max-3xl:justify-self-start">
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
        <TableCell className="text-right @max-3xl:col-start-3 @max-3xl:row-start-1">
          <DurationField entry={entry} editing={editing} />
        </TableCell>
        <TableCell className="@max-3xl:col-start-3 @max-3xl:row-start-2 @max-3xl:justify-self-end">
          <EntryMenu onDelete={() => actions.remove(entry)} />
        </TableCell>
      </TableRow>
      {(editing.ask || editing.error) && (
        <TableRow className="hover:bg-transparent @max-3xl:block">
          <TableCell colSpan={userName === null ? 7 : 8} className="px-4 whitespace-normal @max-3xl:block">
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
