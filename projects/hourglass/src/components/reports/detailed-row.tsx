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
      <TableRow data-testid="detailed-row" data-item-id={entry.id}>
        <TableCell className="w-full pl-4">
          <div className="grid grid-cols-[minmax(10rem,1fr)]">
            <DescriptionField entry={entry} editing={editing} className="w-full truncate text-left" inputClassName="w-full" />
          </div>
        </TableCell>
        <TableCell>
          <div className="w-60">
            <ProjectPicker variant="row" value={entry.project} onChange={(project: ProjectOption | null) => editing.pick({ project })} />
          </div>
        </TableCell>
        <TableCell>
          <div className="w-28">
            <TagPicker variant="row" value={entry.tags} onChange={(tags) => editing.pick({ tags })} />
          </div>
        </TableCell>
        {userName !== null && (
          <TableCell data-testid="detailed-user">
            <div className="max-w-28 truncate" title={userName}>
              {userName}
            </div>
          </TableCell>
        )}
        <TableCell>
          <BillableMark billable={entry.billable} onToggle={editing.toggleBillable} />
        </TableCell>
        <TableCell className="py-1">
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
        <TableCell className="text-right">
          <DurationField entry={entry} editing={editing} />
        </TableCell>
        <TableCell>
          <EntryMenu onDelete={() => actions.remove(entry)} />
        </TableCell>
      </TableRow>
      {(editing.ask || editing.error) && (
        <TableRow className="hover:bg-transparent">
          <TableCell colSpan={userName === null ? 7 : 8} className="px-4 whitespace-normal">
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
