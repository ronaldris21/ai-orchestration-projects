"use client";

import Link from "next/link";
import { useMemo } from "react";
import { applyEdits } from "@/components/tracker/entry-edits";
import { EntryToasts } from "@/components/tracker/entry-toasts";
import { useEntryActions } from "@/components/tracker/use-entry-actions";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Table, TableBody, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { DetailedEntry } from "@/server/reports";
import { DetailedRow } from "./detailed-row";

type Props = {
  /** The totals, which head the entries they total. */
  head: React.ReactNode;
  entries: DetailedEntry[];
  now: Date;
  timeZone: string;
  showUser: boolean;
  filtered: boolean;
};

function NoEntries({ filtered }: { filtered: boolean }) {
  return (
    <EmptyState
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
export function DetailedTable({ head, entries, now, timeZone, showUser, filtered }: Props) {
  const { edits, actions, toasts, dismiss } = useEntryActions();
  const userNames = useMemo(() => new Map(entries.map((e) => [e.id, e.userName])), [entries]);
  // The server's page is the truth after a save, so an entry that left it (moved out of the range or to another page)
  // is not kept on screen the way the tracker keeps one.
  const shown = useMemo(() => applyEdits(entries, { ...edits, seen: {} }), [entries, edits]);

  return (
    <>
      <div className="@container overflow-hidden rounded-lg border bg-card shadow-xs">
        {head}
        <div className="border-t">
          {shown.length === 0 ? (
            <NoEntries filtered={filtered} />
          ) : (
            <div data-testid="detailed-table" data-ux="data">
              {/* Under 960px each entry is a small card of its own lines instead of a row that scrolls sideways. */}
              <Table className="@max-[960px]:block">
                <TableHeader className="@max-[960px]:sr-only">
                  <TableRow className="hover:bg-transparent">
                    <TableHead className="pl-4">Description</TableHead>
                    <TableHead>Project · Client</TableHead>
                    <TableHead>Tags</TableHead>
                    {showUser && <TableHead>User</TableHead>}
                    <TableHead>Billable</TableHead>
                    <TableHead>Time</TableHead>
                    <TableHead className="text-right">Duration</TableHead>
                    <TableHead>
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody className="@max-[960px]:block">
                  {shown.map((entry) => (
                    <DetailedRow key={entry.id} entry={entry} userName={showUser ? (userNames.get(entry.id) ?? null) : null} now={now} timeZone={timeZone} actions={actions} />
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </div>
      </div>
      <EntryToasts toasts={toasts} onDismiss={dismiss} />
    </>
  );
}
