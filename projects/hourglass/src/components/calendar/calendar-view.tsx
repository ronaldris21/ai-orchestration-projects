"use client";

import { useRouter } from "next/navigation";
import { useMemo, useOptimistic, useState, useTransition } from "react";
import { EntryToasts } from "@/components/tracker/entry-toasts";
import { useEntryActions } from "@/components/tracker/use-entry-actions";
import { dayTotals, layoutDay } from "@/lib/calendar/layout";
import { calendarHref, type CalendarView as View } from "@/lib/calendar/nav";
import { localDate, sumDurations, type WeekStart } from "@/lib/time";
import { AddEntryDialog } from "./add-entry-dialog";
import { applyCalendarEdits } from "./calendar-edits";
import { CalendarToolbar } from "./calendar-toolbar";
import { EntryDialog } from "./entry-dialog";
import { TimeGrid, type DayBlocks } from "./time-grid";
import type { CalendarEntry, Draft } from "./types";
import { useNow } from "./use-now";
import { useRunningActions } from "./use-running-actions";
import { setSlot, useZoom } from "./use-zoom";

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
 * The URL is the state of view and date: moving is a navigation, and `pending` says the next range is on its way. `target`
 * is where it is heading, so the toolbar answers at once and a second Next steps on from the first.
 */
function useCalendarNavigation(view: View, date: string, today: string) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [target, setTarget] = useOptimistic({ view, date });
  const go = (to: View, on?: string) =>
    start(() => {
      setTarget({ view: to, date: on ?? today });
      router.push(calendarHref(to, on), { scroll: false });
    });
  return { pending, target, go, refresh: () => start(() => router.refresh()) };
}

/**
 * The calendar: the toolbar, the grid and the two dialogs. Edits made here (and their Undo toasts) work like the tracker's:
 * they show at once, the totals follow, and a refused save is taken back.
 */
export function CalendarView({ entries, view, date, dates, now: serverNow, timeZone, weekStartsOn }: Props) {
  const now = useNow(serverNow);
  const { edits, actions, toasts, dismiss, patch, notify } = useEntryActions();
  const running = useRunningActions({ patch, notify });
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const zoom = useZoom();
  const today = localDate(now, timeZone);
  const navigation = useCalendarNavigation(view, date, today);
  const shown = useMemo(() => applyCalendarEdits(entries, edits), [entries, edits]);
  const totals = useMemo(() => dayTotals(shown, { timeZone, now }), [shown, timeZone, now]);
  const total = sumDurations(dates.map((d) => totals.get(d) ?? 0));
  const open = shown.find((e) => e.id === openId);
  const days = useMemo<DayBlocks[]>(() => dates.map((d) => ({ date: d, blocks: layoutDay(shown, d, { timeZone, now }) })), [dates, shown, timeZone, now]);

  const saved = (on: string) => {
    setDraft(null);
    if (dates.includes(on)) navigation.refresh();
    else navigation.go(view, on);
  };
  const openEntry = (e: CalendarEntry) => setOpenId(e.id);

  return (
    <>
      <CalendarToolbar {...navigation.target} today={today} weekStartsOn={weekStartsOn} total={total} slot={zoom.slot} onSlot={setSlot} onGo={navigation.go} />
      <TimeGrid
        view={view}
        days={days}
        totals={totals}
        total={total}
        slot={zoom.slot}
        zoomReady={zoom.ready}
        pending={navigation.pending}
        now={now}
        timeZone={timeZone}
        onOpen={openEntry}
        onAdd={setDraft}
      />
      <EntryDialog
        entry={open ?? null}
        timeZone={timeZone}
        now={now}
        actions={actions}
        running={running}
        // A Stop that answers late must not close another entry's dialog.
        onClose={() => setOpenId((id) => (id === open?.id ? null : id))}
      />
      <AddEntryDialog draft={draft} timeZone={timeZone} onClose={() => setDraft(null)} onSaved={saved} />
      <EntryToasts toasts={toasts} onDismiss={dismiss} />
    </>
  );
}
