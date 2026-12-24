"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { EntryToasts } from "@/components/tracker/entry-toasts";
import { useEntryActions } from "@/components/tracker/use-entry-actions";
import { dayShares, dayTotals, layoutDay } from "@/lib/calendar/layout";
import { calendarHref, type CalendarView as View } from "@/lib/calendar/nav";
import type { Slot } from "@/lib/calendar/zoom";
import { localDate, type WeekStart } from "@/lib/time";
import { applyCalendarEdits } from "./calendar-edits";
import { CalendarToolbar } from "./calendar-toolbar";
import { EntryDialog } from "./entry-dialog";
import { NewEntryDialog } from "./new-entry-dialog";
import { EmptyRange, TimeGrid } from "./time-grid";
import type { CalendarDay, CalendarEntry, NewSlot } from "./types";
import { useNow } from "./use-now";
import { useRunningActions } from "./use-running-actions";
import { useZoom } from "./use-zoom";

type Props = {
  entries: CalendarEntry[];
  view: View;
  date: string;
  dates: string[];
  now: Date;
  timeZone: string;
  weekStartsOn: WeekStart;
  /** The zoom the URL asks for. */
  slot: Slot | null;
};

/** The entries on screen, with the edits made here, laid out by day with each day's total. */
function useDays(entries: CalendarEntry[], dates: string[], now: Date, timeZone: string) {
  const { edits, actions, toasts, dismiss, patch, notify } = useEntryActions();
  const running = useRunningActions({ patch, notify });
  const shown = useMemo(() => applyCalendarEdits(entries, edits), [entries, edits]);
  const days = useMemo<CalendarDay[]>(() => {
    const totals = dayTotals(shown, { timeZone, now });
    const shares = dayShares(shown, { timeZone });
    return dates.map((d) => ({ date: d, blocks: layoutDay(shown, d, { timeZone, now }), total: totals.get(d) ?? 0, shares: shares.get(d) ?? [] }));
  }, [dates, shown, timeZone, now]);
  return { shown, days, actions, running, toasts, dismiss };
}

/**
 * The calendar: the toolbar, the grid and the two dialogs. Edits made here (and their Undo toasts) work like the tracker's:
 * they show at once, the totals follow, and a refused save is taken back.
 */
export function CalendarView({ entries, view, date, dates, now: serverNow, timeZone, weekStartsOn, slot: urlSlot }: Props) {
  const now = useNow(serverNow);
  const router = useRouter();
  const [busy, startTransition] = useTransition();
  const [slot, zoom] = useZoom(urlSlot);
  const { shown, days, actions, running, toasts, dismiss } = useDays(entries, dates, now, timeZone);
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState<NewSlot | null>(null);
  const [said, setSaid] = useState("");
  const open = shown.find((e) => e.id === openId);
  const go = (to: View, on?: string) => startTransition(() => router.push(calendarHref(to, on, slot), { scroll: false }));

  return (
    <>
      <CalendarToolbar
        view={view}
        date={date}
        today={localDate(now, timeZone)}
        weekStartsOn={weekStartsOn}
        total={days.reduce((sum, d) => sum + d.total, 0)}
        slot={slot}
        onSlot={zoom}
        onGo={go}
      />
      <div className="relative min-h-0 flex-1">
        <TimeGrid view={view} days={days} now={now} timeZone={timeZone} slot={slot} busy={busy} onSlot={zoom} onOpen={(e) => setOpenId(e.id)} onCreate={setCreating} />
        {days.every((d) => d.blocks.length === 0) && <EmptyRange view={view} />}
      </div>
      <EntryDialog
        entry={open ?? null}
        timeZone={timeZone}
        now={now}
        actions={actions}
        running={running}
        // A Stop that answers late must not close another entry's dialog.
        onClose={() => setOpenId((id) => (id === open?.id ? null : id))}
      />
      <NewEntryDialog
        slot={creating}
        now={now}
        timeZone={timeZone}
        onClose={() => setCreating(null)}
        onSaved={(message) => {
          setSaid(message);
          router.refresh();
        }}
      />
      <p role="status" className="sr-only">
        {said}
      </p>
      <EntryToasts toasts={toasts} onDismiss={dismiss} />
    </>
  );
}
