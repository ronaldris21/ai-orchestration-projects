"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState, useTransition } from "react";
import { EntryToasts } from "@/components/tracker/entry-toasts";
import { useEntryActions } from "@/components/tracker/use-entry-actions";
import { dayParts, dayTotals } from "@/lib/calendar/layout";
import { calendarHref, type CalendarView as View } from "@/lib/calendar/nav";
import { localDate, type WeekStart } from "@/lib/time";
import { applyCalendarEdits } from "./calendar-edits";
import { CalendarToolbar } from "./calendar-toolbar";
import { EntryDialog } from "./entry-dialog";
import { NewEntryDialog, type Draft } from "./new-entry-dialog";
import { TimeGrid } from "./time-grid";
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

/** Moving to another view or range. The URL is the state; the old grid stays, dimmed, until the new one arrives. */
function useGo() {
  const router = useRouter();
  const [busy, startTransition] = useTransition();
  const go = (view: View, date?: string) => startTransition(() => router.push(calendarHref(view, date)));
  return { busy, go, reload: () => startTransition(() => router.refresh()) };
}

/**
 * The calendar: the toolbar, the grid, and the dialogs that add and edit. Edits made here (and their Undo toasts) work
 * like the tracker's: they show at once, the totals follow, and a refused save is taken back.
 */
export function CalendarView({ entries, view, date, dates, now: serverNow, timeZone, weekStartsOn }: Props) {
  const now = useNow(serverNow);
  const today = localDate(now, timeZone);
  const { busy, go, reload } = useGo();
  const { edits, actions, toasts, dismiss, patch, notify } = useEntryActions();
  const running = useRunningActions({ patch, notify });
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const shown = useMemo(() => applyCalendarEdits(entries, edits), [entries, edits]);
  const totals = useMemo(() => dayTotals(shown, { timeZone, now }), [shown, timeZone, now]);
  const days = useMemo(() => dates.map((d) => ({ date: d, parts: dayParts(shown, d, { timeZone, now }) })), [dates, shown, timeZone, now]);
  const open = shown.find((e) => e.id === openId);
  const total = dates.reduce((sum, d) => sum + (totals.get(d) ?? 0), 0);

  return (
    <>
      <CalendarToolbar view={view} date={date} today={today} weekStartsOn={weekStartsOn} total={total} onGo={go} />
      <TimeGrid
        view={view}
        days={days}
        totals={totals}
        today={today}
        now={now}
        timeZone={timeZone}
        busy={busy}
        onOpen={(e) => setOpenId(e.id)}
        onCreate={(day, start, minutes) => setDraft({ date: day, start, minutes })}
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
      <NewEntryDialog
        draft={draft}
        timeZone={timeZone}
        onClose={() => setDraft(null)}
        onSaved={() => {
          setDraft(null);
          reload();
        }}
      />
      <EntryToasts toasts={toasts} onDismiss={dismiss} />
    </>
  );
}
