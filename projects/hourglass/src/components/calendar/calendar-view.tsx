"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { EntryToasts } from "@/components/tracker/entry-toasts";
import { useEntryActions } from "@/components/tracker/use-entry-actions";
import { dayTotals, layoutDay } from "@/lib/calendar/layout";
import { rangeLabel, type CalendarView as View } from "@/lib/calendar/nav";
import type { WeekStart } from "@/lib/time";
import { applyCalendarEdits } from "./calendar-edits";
import { CalendarToolbar } from "./calendar-toolbar";
import { EntryDialog } from "./entry-dialog";
import { TimeGrid, type DayBlocks } from "./time-grid";
import type { CalendarEntry } from "./types";
import { useNow } from "./use-now";
import { useRunningActions } from "./use-running-actions";

type Props = {
  entries: CalendarEntry[];
  view: View;
  date: string;
  dates: string[];
  now: Date;
  timeZone: string;
  weekStartsOn: WeekStart;
};

/**
 * The calendar: the toolbar, the grid and the edit dialog. Edits made here (and their Undo toasts) work like the tracker's:
 * they show at once, the day totals follow, and a refused save is taken back.
 */
export function CalendarView({ entries, view, date, dates, now: serverNow, timeZone, weekStartsOn }: Props) {
  const now = useNow(serverNow);
  const [skewMs] = useState(() => serverNow.getTime() - Date.now());
  const { edits, actions, toasts, dismiss, patch, notify } = useEntryActions();
  const running = useRunningActions({ patch, notify });
  const [openId, setOpenId] = useState<string | null>(null);
  const shown = useMemo(() => applyCalendarEdits(entries, edits), [entries, edits]);
  const totals = useMemo(() => dayTotals(shown, { timeZone, now }), [shown, timeZone, now]);
  const open = shown.find((e) => e.id === openId);
  const days = useMemo<DayBlocks[]>(() => dates.map((d) => ({ date: d, blocks: layoutDay(shown, d, { timeZone, now }) })), [dates, shown, timeZone, now]);
  const empty = days.every((d) => d.blocks.length === 0);

  return (
    <>
      <CalendarToolbar view={view} date={date} range={rangeLabel(view, date, weekStartsOn)} />
      {empty && (
        <p data-testid="calendar-empty" role="status" className="text-sm text-muted-foreground">
          No time tracked this {view}.{" "}
          <Link href="/tracker" className="rounded-sm font-medium text-primary underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Track time
          </Link>
        </p>
      )}
      <TimeGrid view={view} days={days} totals={totals} now={now} timeZone={timeZone} onOpen={(e) => setOpenId(e.id)} />
      <EntryDialog
        entry={open ?? null}
        timeZone={timeZone}
        now={now}
        serverNow={() => Date.now() + skewMs}
        actions={actions}
        running={running}
        // A Stop that answers late must not close another entry's dialog.
        onClose={() => setOpenId((id) => (id === open?.id ? null : id))}
      />
      <EntryToasts toasts={toasts} onDismiss={dismiss} />
    </>
  );
}
