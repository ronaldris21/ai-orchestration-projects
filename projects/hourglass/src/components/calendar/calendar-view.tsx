"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { applyEdits } from "@/components/tracker/entry-edits";
import { EntryToasts } from "@/components/tracker/entry-toasts";
import { useEntryActions } from "@/components/tracker/use-entry-actions";
import { TooltipProvider } from "@/components/ui/tooltip";
import { dayTotals } from "@/lib/calendar/layout";
import { calendarHref, parseSlot, type CalendarView as View, type SlotMinutes } from "@/lib/calendar/nav";
import { localDate, type WeekStart } from "@/lib/time";
import { CalendarToolbar } from "./calendar-toolbar";
import { CreateDialog, type Slot } from "./create-dialog";
import { SLOT_PX } from "./entry-block";
import { EntryDialog } from "./entry-dialog";
import { TimeGrid } from "./time-grid";
import { isFinished, type CalendarEntry } from "./types";
import { useNow } from "./use-now";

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
 * The zoom lives in the URL (`?zoom=15`), written with the History API so zooming asks the server for nothing. The state
 * changes with the press itself: the URL's value only arrives a render later, which would leave a button live at its end.
 */
function useSlot() {
  const fromUrl = parseSlot(useSearchParams().get("zoom"));
  const [{ slot, seen }, setState] = useState({ slot: fromUrl, seen: fromUrl });
  // Back and forward change the URL under us.
  if (seen !== fromUrl) setState({ slot: fromUrl, seen: fromUrl });
  const setSlot = (next: SlotMinutes) => {
    setState((state) => ({ ...state, slot: next }));
    const url = new URL(window.location.href);
    url.searchParams.set("zoom", String(next));
    window.history.replaceState(null, "", url);
  };
  return [slot, setSlot] as const;
}

/** Often enough that the now line and a running block are never more than about a pixel behind. */
const tickFor = (slot: SlotMinutes) => Math.max(5_000, Math.min(30_000, (60_000 * slot) / SLOT_PX));

/**
 * The calendar: the toolbar, the grid and the dialogs. Edits made here (and their Undo toasts) work like the tracker's:
 * they show at once, the day totals follow, and a refused save is taken back.
 */
export function CalendarView({ entries, view, date, dates, now: serverNow, timeZone, weekStartsOn }: Props) {
  const router = useRouter();
  const [slot, setSlot] = useSlot();
  const now = useNow(serverNow, tickFor(slot));
  const { edits, actions, toasts, dismiss } = useEntryActions();
  const [openId, setOpenId] = useState<string | null>(null);
  const [creating, setCreating] = useState<Slot | null>(null);
  const shown = useMemo<CalendarEntry[]>(() => [...applyEdits(entries.filter(isFinished), edits), ...entries.filter((e) => !isFinished(e))], [entries, edits]);
  const totals = useMemo(() => dayTotals(shown, { timeZone, now }), [shown, timeZone, now]);
  const totalSeconds = dates.reduce((sum, d) => sum + (totals.get(d) ?? 0), 0);
  const open = shown.find((e) => e.id === openId);

  return (
    <TooltipProvider delay={300}>
      <CalendarToolbar
        view={view}
        date={date}
        today={localDate(now, timeZone)}
        weekStartsOn={weekStartsOn}
        slot={slot}
        totalSeconds={totalSeconds}
        onPick={(nextView, nextDate) => router.push(calendarHref(nextView, nextDate, slot))}
        onSlot={setSlot}
      />
      <TimeGrid
        view={view}
        dates={dates}
        entries={shown}
        totals={totals}
        totalSeconds={totalSeconds}
        now={now}
        timeZone={timeZone}
        slot={slot}
        onSlot={setSlot}
        onOpen={(e) => setOpenId(e.id)}
        onCreate={(day, startMinute, minutes) => setCreating({ date: day, startMinute, minutes })}
      />
      <EntryDialog entry={open && isFinished(open) ? open : null} timeZone={timeZone} actions={actions} onClose={() => setOpenId(null)} />
      <CreateDialog
        slot={creating}
        now={now}
        timeZone={timeZone}
        onClose={() => setCreating(null)}
        onSaved={() => {
          setCreating(null);
          router.refresh();
        }}
      />
      <EntryToasts toasts={toasts} onDismiss={dismiss} />
    </TooltipProvider>
  );
}
