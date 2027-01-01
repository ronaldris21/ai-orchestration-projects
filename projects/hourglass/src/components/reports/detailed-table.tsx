"use client";

import Link from "next/link";
import { useMemo } from "react";
import { applyEdits } from "@/components/tracker/entry-edits";
import type { EntryView } from "@/components/tracker/entry-row";
import { EntryToasts } from "@/components/tracker/entry-toasts";
import { useEntryActions } from "@/components/tracker/use-entry-actions";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, TableBody, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { DetailedEntry } from "@/server/reports";
import { DetailedRow } from "./detailed-row";

/** `currency` is absent, not null, for a member: nothing about amounts is sent to their browser. */
type Props = { entries: DetailedEntry[]; now: Date; timeZone: string; showUser: boolean; currency?: string; filtered: boolean; totals: React.ReactNode; action: React.ReactNode };

/** False once an edit on screen changes what the amount comes from: only the server knows the new one. */
const pricedAs = (served: EntryView, shown: EntryView): boolean =>
  served.durationSeconds === shown.durationSeconds &&
  served.billable === shown.billable &&
  served.startedAt.getTime() === shown.startedAt.getTime() &&
  served.project?.id === shown.project?.id;

function NoEntries({ filtered }: { filtered: boolean }) {
  return (
    <EmptyState
      bordered
      data-testid="detailed-empty"
      title={filtered ? "No time matches these filters" : "No time tracked in this range"}
      description={filtered ? "Change or clear the filters, or pick another date range." : "Pick another date range, or track time in the Time tracker."}
      action={
        <Link href="/tracker" className={cn(buttonVariants({ variant: "outline" }))}>
          Open Time tracker
        </Link>
      }
    />
  );
}

/** One page of the detailed report. Its rows edit, delete and undo like the tracker's, through the same actions. */
export function DetailedTable({ entries, now, timeZone, showUser, currency, filtered, totals, action }: Props) {
  const { edits, actions, toasts, dismiss } = useEntryActions();
  const served = useMemo(() => new Map(entries.map((e) => [e.id, e])), [entries]);
  // The server's page is the truth after a save, so an entry that left it (moved out of the range or to another page)
  // is not kept on screen the way the tracker keeps one.
  const shown = useMemo(() => applyEdits(entries, { ...edits, seen: {} }), [entries, edits]);

  return (
    <>
      {shown.length === 0 ? (
        <>
          {totals}
          <NoEntries filtered={filtered} />
        </>
      ) : (
        // Where the columns would scroll sideways each entry is a small card of three lines. The Amount column needs more
        // room, so the card's name says whether it is there: globals.css has the width for each.
        <div data-testid="detailed-table" className={cn("overflow-hidden rounded-lg border bg-card shadow-xs", currency ? "@container/entries-with-amounts" : "@container/entries")}>
          <div className="flex flex-wrap items-start gap-x-3 gap-y-1 border-b px-3 py-2 entry-rows:px-4">
            <div className="min-w-0 flex-1">{totals}</div>
            {action}
          </div>
          <Table className="block entry-rows:table">
            <TableHeader className="sr-only entry-rows:not-sr-only entry-rows:table-header-group entry-rows:bg-muted/50">
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4">Description</TableHead>
                <TableHead>Project · Client</TableHead>
                <TableHead>Tags</TableHead>
                {showUser && <TableHead>User</TableHead>}
                <TableHead>Billable</TableHead>
                <TableHead>Time</TableHead>
                <TableHead className="text-right">Duration</TableHead>
                {currency && <TableHead className="text-right">Amount</TableHead>}
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody className="block entry-rows:table-row-group">
              {shown.map((entry) => {
                const from = served.get(entry.id);
                const worth = from && pricedAs(from, entry) ? from.worth : undefined;
                return <DetailedRow key={entry.id} entry={entry} userName={showUser ? (from?.userName ?? null) : null} now={now} timeZone={timeZone} currency={currency} worth={worth} actions={actions} />;
              })}
            </TableBody>
          </Table>
        </div>
      )}
      <EntryToasts toasts={toasts} onDismiss={dismiss} />
    </>
  );
}
