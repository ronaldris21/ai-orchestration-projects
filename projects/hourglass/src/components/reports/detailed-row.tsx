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
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import type { EntryWorth } from "@/server/reports";

// Stacked, the cells wrap in the order they are written, so Tab goes as the row reads: the description; then the
// project and tags; then billable, the time (with the date and the user), the duration and the menu.
const ROW = "flex h-auto flex-wrap items-center gap-x-1 px-2 py-1 @[1110px]:table-row @[1110px]:h-11 @[1110px]:p-0";
// In the table the description and the project share what the other columns leave.
const CELL = "block px-0.5 py-0 @[1110px]:table-cell @[1110px]:p-2";

// On a phone the time and the duration leave no room for an amount, so it ends the card on a line of its own.
const WORTH_CELL = "text-right whitespace-nowrap tabular-nums @max-[32rem]:order-last @max-[32rem]:basis-full @max-[32rem]:pr-11.5 @max-[32rem]:pb-1";

/** The entry's date; a stacked row has no User column, so the person follows it. */
function DateLine({ date, userName }: { date: string; userName: string | null }) {
  return (
    <span className="flex max-w-full text-left text-xs @[1110px]:max-w-56">
      <span data-testid="detailed-date" className="shrink-0">
        {date}
      </span>
      {userName !== null && <span className="truncate whitespace-pre @[1110px]:hidden"> · {userName}</span>}
    </span>
  );
}

/** The amount, and under it the rate it comes from. Nothing while an edit waits for the server's amount. */
function Worth({ worth, currency }: { worth: EntryWorth | undefined; currency: string }) {
  if (!worth) return null;
  return (
    <>
      {worth.amountMinor === null ? "—" : formatMoney(worth.amountMinor, currency)}
      {worth.rateMinor !== null && <span className="hidden text-xs text-muted-foreground @[1110px]:block">{formatMoney(worth.rateMinor, currency)}/h</span>}
    </>
  );
}

/** For a member, who only ever sees their own time and no money, `userName` is null and `currency` undefined: neither column is there. */
type Props = { entry: EntryView; userName: string | null; now: Date; timeZone: string; currency: string | undefined; worth: EntryWorth | undefined; actions: RowActions };

export const DetailedRow = memo(function DetailedRow({ entry, userName, now, timeZone, currency, worth, actions }: Props) {
  const editing = useEntryEditing(entry, actions);
  const fmt = useFormat();
  return (
    <>
      <TableRow data-testid="detailed-row" data-item-id={entry.id} className={ROW}>
        <TableCell className={cn(CELL, "min-w-0 basis-full @[1110px]:w-1/2 @[1110px]:pl-4")}>
          <div className="grid grid-cols-[minmax(0,1fr)] @[1110px]:grid-cols-[minmax(10rem,1fr)]">
            <DescriptionField entry={entry} editing={editing} className="w-full truncate text-left" inputClassName="w-full" />
          </div>
        </TableCell>
        <TableCell className={cn(CELL, "min-w-0 flex-1 @[1110px]:w-1/2")}>
          <div className="@[1110px]:grid @[1110px]:grid-cols-[minmax(10rem,1fr)]">
            <ProjectPicker variant="row" value={entry.project} onChange={(project: ProjectOption | null) => editing.pick({ project })} />
          </div>
        </TableCell>
        <TableCell className={cn(CELL, "max-w-2/5 min-w-0")}>
          <div className="@[1110px]:w-24">
            <TagPicker variant="row" value={entry.tags} onChange={(tags) => editing.pick({ tags })} />
          </div>
        </TableCell>
        {userName !== null && (
          <TableCell data-testid="detailed-user" className={cn(CELL, "hidden min-w-0")}>
            <div className="truncate @[1110px]:max-w-28" title={userName}>
              {userName}
            </div>
          </TableCell>
        )}
        {/* Stacked, this ends the line of the project and tags; the table doesn't have it. */}
        <TableCell aria-hidden className="basis-full p-0 @[1110px]:hidden" />
        <TableCell className={CELL}>
          <BillableMark billable={entry.billable} onToggle={editing.toggleBillable} />
        </TableCell>
        <TableCell className={cn(CELL, "min-w-0 flex-1 @[1110px]:py-1 [&_button>span]:text-left @max-[1110px]:[&_button]:max-w-full @max-[1110px]:[&_button>span]:min-w-0")}>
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
        {currency && (
          <TableCell data-testid="detailed-amount" className={cn(CELL, WORTH_CELL)}>
            <Worth worth={worth} currency={currency} />
          </TableCell>
        )}
        <TableCell className={CELL}>
          <EntryMenu onDelete={() => actions.remove(entry)} />
        </TableCell>
      </TableRow>
      {(editing.ask || editing.error) && (
        <TableRow className="block hover:bg-transparent @[1110px]:table-row">
          <TableCell colSpan={7 + Number(userName !== null) + Number(currency !== undefined)} className="block px-4 whitespace-normal @[1110px]:table-cell">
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
