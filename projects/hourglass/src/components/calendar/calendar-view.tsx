"use client";

import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { EntryToasts } from "@/components/tracker/entry-toasts";
import { TimerToast } from "@/components/tracker/timer-toast";
import { useEntryActions } from "@/components/tracker/use-entry-actions";
import { useStillRuns } from "@/components/tracker/use-still-runs";
import { dayTotals, layoutDay } from "@/lib/calendar/layout";
import type { CalendarView as View } from "@/lib/calendar/nav";
import { DEFAULT_SLOT, parseSlot, type Slot } from "@/lib/calendar/zoom";
import { localDate, sumDurations, type WeekStart } from "@/lib/time";
import { applyCalendarEdits } from "./calendar-edits";
import { CalendarToolbar } from "./calendar-toolbar";
import { CreateEntryDialog, type Draft } from "./create-entry-dialog";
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
 * The zoom level lives in the URL (`?zoom=15`), rewritten in place: changing it asks the server for nothing. The router
 * reads that change a moment later, so the pressed value is held until then and a second quick press steps on from it.
 */
function useSlot(): [Slot, (slot: Slot) => void] {
  const fromUrl = parseSlot(useSearchParams().get("zoom"));
  const [pressed, setPressed] = useState<Slot | null>(null);
  if (pressed !== null && pressed === fromUrl) setPressed(null);
  const setSlot = (next: Slot) => {
    setPressed(next);
    const url = new URL(window.location.href);
    if (next === DEFAULT_SLOT) url.searchParams.delete("zoom");
    else url.searchParams.set("zoom", String(next));
    window.history.replaceState(null, "", url);
  };
  return [pressed ?? fromUrl, setSlot];
}

/**
 * The calendar: the toolbar, the grid and the two dialogs. Edits made here (and their Undo toasts) work like the tracker's:
 * they show at once, the day totals follow, and a refused save is taken back.
 */
export function CalendarView({ entries, view, date, dates, now: serverNow, timeZone, weekStartsOn }: Props) {
  const now = useNow(serverNow);
  const { edits, actions, toasts, dismiss, patch, notify } = useEntryActions();
  const { text: stillRuns, say, close } = useStillRuns(entries.find((e) => !e.endedAt)?.id ?? null, entries);
  const running = useRunningActions({ patch, notify, say, close });
  const [openId, setOpenId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [slot, setSlot] = useSlot();
  const shown = useMemo(() => applyCalendarEdits(entries, edits), [entries, edits]);
  const totals = useMemo(() => dayTotals(shown, { timeZone, now }), [shown, timeZone, now]);
  const open = shown.find((e) => e.id === openId);
  const days = useMemo<DayBlocks[]>(() => dates.map((d) => ({ date: d, blocks: layoutDay(shown, d, { timeZone, now }) })), [dates, shown, timeZone, now]);
  const total = sumDurations(dates.map((d) => totals.get(d) ?? 0));

  return (
    <>
      <CalendarToolbar view={view} date={date} today={localDate(now, timeZone)} weekStartsOn={weekStartsOn} slot={slot} onSlot={setSlot} total={total} />
      <TimeGrid view={view} days={days} totals={totals} now={now} timeZone={timeZone} slot={slot} onSlot={setSlot} onOpen={(e) => setOpenId(e.id)} onCreate={setDraft} />
      <EntryDialog
        entry={open ?? null}
        timeZone={timeZone}
        now={now}
        actions={actions}
        running={running}
        // A Stop that answers late must not close another entry's dialog.
        onClose={() => setOpenId((id) => (id === open?.id ? null : id))}
      />
      <CreateEntryDialog
        draft={draft}
        timeZone={timeZone}
        onClose={(closed) => setDraft((d) => (d === closed ? null : d))}
        onRefused={(text) => notify({ kind: "error", text })}
      />
      <EntryToasts toasts={toasts} onDismiss={dismiss} />
      {stillRuns && toasts.length === 0 && <TimerToast kind="error" text={stillRuns} onClose={close} />}
    </>
  );
}
