"use client";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { useFormat } from "@/lib/format/provider";
import { addDays, groupEntriesByWeekAndDay, type DayGroup } from "@/lib/time";
import { applyEdits } from "./entry-edits";
import { EntryRow, type EntryView } from "./entry-row";
import { EntryToasts } from "./entry-toasts";
import { useTimerRunning } from "./timer-running";
import { useEntryActions, type RowActions } from "./use-entry-actions";

type Page = { entries: EntryView[]; from: string; hasOlder: boolean };
type Load = (date: string) => Promise<{ ok: true; value: Page } | { ok: false }>;

type Props = {
  firstPage: Page;
  loadOlder: Load;
  loadSince: Load;
  now: Date;
};

/** What the list holds: everything from `from` on, and the range "Load more" was last asked for when that came back empty. */
type List = Page & { emptyRange?: string };
/** The browser's last read of the list, with the server's page that was on screen when it was asked for. */
type Read = { list: List; under: Page };

/**
 * The list on screen. The server's page covers the last two weeks and comes again after a write; a read by the browser
 * replaces it until then. A list that reaches further back than the page stays until it has been read again.
 */
const listOnScreen = (page: Page, read: Read | undefined): List => (read && (read.under === page || read.list.from < page.from) ? read.list : page);

/**
 * The list, and how it moves: "Load more" adds two weeks to it, and it is read again as one range, from its oldest
 * loaded day on, when the server's page comes again or the tab gets focus. So a write, here or in another tab, shows
 * wherever its date falls.
 */
function useEntryList({ firstPage, loadOlder, loadSince }: Omit<Props, "now">, onPage: () => void) {
  const fmt = useFormat();
  const [read, setRead] = useState<Read>();
  const [loading, startLoading] = useTransition();
  const list = listOnScreen(firstPage, read);
  const latest = useRef({ page: firstPage, list });
  useEffect(() => {
    latest.current = { page: firstPage, list };
  });

  const readAgain = useCallback(() => {
    const ask = async (): Promise<void> => {
      const { page: under, list: asked } = latest.current;
      const result = await loadSince(asked.from).catch(() => undefined); // offline: the next focus or write reads it
      if (!result?.ok) return;
      // "Load more" landed while this was on its way: the answer is short of what is shown, so ask again.
      if (latest.current.list.from < asked.from) return ask();
      setRead({ list: result.value, under });
    };
    return ask();
  }, [loadSince]);

  useEffect(() => {
    // The server's page is enough for a list that goes no further back than it does.
    if (latest.current.list.from < firstPage.from) void readAgain().then(onPage);
    else onPage();
  }, [firstPage, readAgain, onPage]);

  useEffect(() => {
    const onFocus = () => void readAgain();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [readAgain]);

  function loadMore(now: Date) {
    const before = list.from;
    startLoading(async () => {
      const result = await loadOlder(before);
      if (!result.ok) return;
      const { entries, from, hasOlder } = result.value;
      const { page: under, list: shown } = latest.current;
      const emptyRange = entries.length ? undefined : fmt.dateRange(from, addDays(before, -1), now);
      setRead({ list: { entries: [...shown.entries, ...entries], from, hasOlder, emptyRange }, under });
    });
  }

  return { list, loading, loadMore };
}

export function EntryListView({ firstPage, loadOlder, loadSince, now }: Props) {
  const fmt = useFormat();
  const { timeZone, weekStartsOn } = fmt;
  const { showRunning, running, release } = useTimerRunning();
  const runningRef = useRef(running);
  useEffect(() => {
    runningRef.current = running;
  }, [running]);
  const releaseStopped = useCallback(() => {
    if (!runningRef.current) release();
  }, [release]);
  const { list, loading, loadMore } = useEntryList({ firstPage, loadOlder, loadSince }, releaseStopped);
  const { edits, actions, toasts, dismiss } = useEntryActions();
  const weeks = useMemo(
    () => groupEntriesByWeekAndDay(applyEdits(list.entries, edits), { timeZone, weekStartsOn, now }),
    [list.entries, edits, timeZone, weekStartsOn, now],
  );
  const { hasOlder, emptyRange } = list;

  const empty = weeks.length === 0 && !hasOlder;

  return (
    <>
      {empty ? (
        showRunning ? (
          <EmptyState bordered data-testid="entry-list-empty" title="Your timer is running" description="The entry appears here when you stop it." />
        ) : (
          <EmptyState
            bordered
            data-testid="entry-list-empty"
            title="No time tracked yet"
            description="Start the timer above, or switch to manual mode to add a past entry."
          />
        )
      ) : (
        <section aria-label="Time entries" className="flex flex-col gap-6">
          {weeks.length === 0 && <p className="text-sm text-muted-foreground">Nothing tracked in the last two weeks.</p>}
          {weeks.map((week) => (
            <div key={week.weekStartDate} data-testid="entry-week" className="flex flex-col gap-3">
              <div className="flex items-baseline justify-between">
                <h2 className="text-base font-semibold">{fmt.weekLabel(week.weekStartDate, now)}</h2>
                <p className="text-sm text-muted-foreground">
                  Week total <span data-testid="week-total" className="ml-1 text-sm font-semibold text-foreground tabular-nums">{fmt.duration(week.totalSeconds)}</span>
                </p>
              </div>
              {week.days.map((day) => (
                <DayCard key={day.date} day={day} now={now} timeZone={timeZone} actions={actions} />
              ))}
            </div>
          ))}
          {emptyRange && <p className="text-center text-sm text-muted-foreground" role="status">Nothing tracked {emptyRange}.</p>}
          {hasOlder ? (
            <div className="flex justify-center">
              <Button variant="outline" onClick={() => loadMore(now)} disabled={loading}>
                {loading ? "Loading…" : "Load more"}
              </Button>
            </div>
          ) : (
            <p data-testid="entry-list-end" className="text-center text-sm text-muted-foreground">No older entries.</p>
          )}
        </section>
      )}
      <EntryToasts toasts={toasts} onDismiss={dismiss} />
    </>
  );
}

function DayCard({ day, now, timeZone, actions }: { day: DayGroup<EntryView>; now: Date; timeZone: string; actions: RowActions }) {
  const fmt = useFormat();
  return (
    <article data-testid="entry-day" className="overflow-hidden rounded-lg border bg-card shadow-xs [contain-intrinsic-size:auto_12rem] [content-visibility:auto]">
      <header className="flex h-10 items-center justify-between border-b bg-muted/50 px-4">
        <h3 className="text-sm font-medium">{fmt.dayLabel(day.start, now)}</h3>
        <p className="text-xs text-muted-foreground">
          Total <span data-testid="day-total" className="ml-1 text-sm font-semibold text-foreground tabular-nums">{fmt.duration(day.totalSeconds)}</span>
        </p>
      </header>
      <ul className="@container divide-y">
        {day.entries.map((entry) => (
          <EntryRow key={entry.id} entry={entry} timeZone={timeZone} actions={actions} />
        ))}
      </ul>
    </article>
  );
}
