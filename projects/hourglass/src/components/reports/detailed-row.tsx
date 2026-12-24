"use client";

import { memo } from "react";
import { EntryMenu } from "@/components/tracker/entry-menu";
import { BillableMark, DescriptionField, DurationField, EntryNotices, TimesField, useEntryEditing, type EntryView } from "@/components/tracker/entry-row";
import type { ProjectOption } from "@/components/tracker/picker-types";
import { ProjectPicker } from "@/components/tracker/project-picker";
import { TagPicker } from "@/components/tracker/tag-picker";
import type { RowActions } from "@/components/tracker/use-entry-actions";
import { TableCell, TableRow } from "@/components/ui/table";
import { localDate } from "@/lib/time";

/** `userName` is null when the table has no User column: a member only ever sees their own time. */
type Props = { entry: EntryView; userName: string | null; timeZone: string; actions: RowActions };

export const DetailedRow = memo(function DetailedRow({ entry, userName, timeZone, actions }: Props) {
  const editing = useEntryEditing(entry, actions);
  return (
    <>
      <TableRow data-testid="detailed-row">
        <TableCell data-testid="detailed-date" className="pl-4 tabular-nums">
          {localDate(entry.startedAt, timeZone)}
        </TableCell>
        <TableCell className="w-full max-w-0">
          <div className="flex min-w-40">
            <DescriptionField entry={entry} editing={editing} className="w-full truncate text-left" inputClassName="w-full" />
          </div>
        </TableCell>
        <TableCell>
          <div className="w-44">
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
        <TableCell>
          <TimesField entry={entry} timeZone={timeZone} actions={actions} />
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
          <TableCell colSpan={userName === null ? 8 : 9} className="px-4 whitespace-normal">
            <EntryNotices editing={editing} timeZone={timeZone} />
          </TableCell>
        </TableRow>
      )}
    </>
  );
});
