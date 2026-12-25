"use client";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { attempt } from "@/lib/action-failure";
import { useFormat } from "@/lib/format/provider";
import { addDays, groupEntriesByWeekAndDay, startOfLocalDay, type DayGroup } from "@/lib/time";
import { applyEdits } from "./entry-edits";
import { EntryRow, type EntryView } from "./entry-row";
import { EntryToasts } from "./entry-toasts";
import { HoldableRow, useHeldRows } from "./row-hold";
import { useTimerRunning } from "./timer-running";
import { useEntryActions, type RowActions } from "./use-entry-actions";
import type { EntryPage as Page } from "@/app/(app)/tracker/entry-list-actions";

type Load = (date: string) => Promise<{ ok: true; value: Page } | { ok: false; error?: string }>;

type Props = {
  firstPage: Page;
  loadOlder: Load;
  loadSince: Load;
  now: Date;
};

type Source = Omit<Props, "now"> & Pick<ReturnType<typeof useEntryActions>, "readAsked">;

/**
 * What the list holds: everything from `from` on. `empty` is the range "Load more" was last asked for when that came back
 * empty. A newer server page means a write, which may have filled it, so it is forgotten then.
 */
type List = Page & { empty?: { label: string; before: string } };

/**
 * `next`, with the object from `prev` for every entry that has not changed: its memoized row does not render again. With
 * nothing changed at all it is `prev` itself, so the list is not grouped by week and day again either.
 */
function keepUnchanged(prev: EntryView[], next: EntryView[]): EntryView[] {
  const old = new Map(prev.map((e) => [e.id, e]));
  const out = next.map((e) => {
    const was = old.get(e.id);
    return was && JSON.stringify(was) === JSON.stringify(e) ? was : e;
  });
  return out.length === prev.length && out.every((e, i) => e === prev[i]) ? prev : out;
}

/**
 * The list on screen. The server's page covers the last two weeks and comes again after a write; a read by the browser
 * replaces it while it is the newer of the two, which the order they arrive in does not tell (`readAt`, CLK-413). A list
 * that reaches further back than a newer page is that page, followed by what the last read holds from before it, until it
 * has been read again: a read that fails never hides what the page shows.
 */
function listOnScreen(page: Page, read: List | undefined, timeZone: string): List {
  if (!read || read.workspaceId !== page.workspaceId) return page;
  if (read.readAt >= page.readAt) return read;
  const recent = keepUnchanged(read.entries, page.entries);
  if (read.from >= page.from) return { ...page, entries: recent };
  const start = startOfLocalDay(page.from, timeZone);
  return { ...read, entries: [...recent, ...read.entries.filter((e) => e.startedAt < start)], empty: undefined };
}

/**
 * The list, and how it moves: "Load more" adds two weeks to it, and it is read again as one range, from its oldest
 * loaded day on, when the tab gets focus, or when the server's page comes again and does not reach that far back. So a
 * write, here or in another tab, shows wherever its date falls. An answer for another workspace than the page's is dropped.
 * A read that goes on screen takes over from this tab's earlier edits (`readAsked`).
 */
function useEntryList({ firstPage, loadOlder, loadSince, readAsked }: Source, onPage: () => void) {
  const fmt = useFormat();
  const { timeZone } = fmt;
  const [read, setRead] = useState<List>();
  const [loading, startLoading] = useTransition();
  const [problem, setProblem] = useState<string>();
  const list = useMemo(() => listOnScreen(firstPage, read, timeZone), [firstPage, read, timeZone]);
  const latest = useRef({ page: firstPage, list });
  useEffect(() => {
    latest.current = { page: firstPage, list };
  });
  // The read for a server page failed, so `onPage` is still to come.
  const owed = useRef(false);

  /** True once the list holds a new read. */
  const readAgain = useCallback(() => {
    const ask = async (): Promise<boolean> => {
      const { page: under, list: asked } = latest.current;
      const onScreen = readAsked();
      const result = await loadSince(asked.from).catch(() => undefined); // offline: the next focus or write reads it
      if (!result?.ok || result.value.workspaceId !== under.workspaceId) return false;
      // "Load more" landed while this was on its way: the answer is short of what is shown, so ask again.
      if (latest.current.list.from < asked.from) return ask();
      const { entries: shown, empty } = latest.current.list;
      const entries = keepUnchanged(shown, result.value.entries);
      const stillEmpty = empty && !entries.some((e) => e.startedAt < startOfLocalDay(empty.before, timeZone));
      setRead({ ...result.value, entries, empty: stillEmpty ? empty : undefined });
      onScreen(result.value.entries, startOfLocalDay(result.value.from, timeZone));
      return true;
    };
    return ask();
  }, [loadSince, readAsked, timeZone]);

  const settle = useCallback(
    (done: boolean) => {
      owed.current = !done;
      if (done) onPage();
    },
    [onPage],
  );

  useEffect(() => {
    // The server's page is enough for a list that goes no further back than it does.
    if (latest.current.list.from < firstPage.from) void readAgain().then(settle);
    else settle(true);
  }, [firstPage, readAgain, settle]);

  useEffect(() => {
    const onFocus = () => void readAgain().then((done) => done && owed.current && settle(true));
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [readAgain, settle]);

  function loadMore(now: Date) {
    const before = list.from;
    setProblem(undefined);
    startLoading(async () => {
      const result = await attempt<Awaited<ReturnType<Load>>>(() => loadOlder(before), { tried: "load more entries", done: null }, (error) => ({ ok: false, error }));
      if (!result.ok) return setProblem(result.error);
      if (result.value.workspaceId !== latest.current.page.workspaceId) return;
      const { entries, from, hasOlder, workspaceId } = result.value;
      const { list: shown } = latest.current;
      const empty = entries.length ? undefined : { label: fmt.dateRange(from, addDays(before, -1), now), before };
      // What was shown is the older part, so the whole is as new as that.
      setRead({ entries: [...shown.entries, ...entries], from, hasOlder, workspaceId, empty, readAt: shown.readAt });
    });
  }

  return { list, loading, loadMore, problem };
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
  const { edits, actions, toasts, dismiss, readAsked } = useEntryActions();
  const { list, loading, loadMore, problem } = useEntryList({ firstPage, loadOlder, loadSince, readAsked }, releaseStopped);
  const shown = useMemo(() => applyEdits(list.entries, edits), [list.entries, edits]);
  const { placed, current, hold } = useHeldRows(shown, list.workspaceId, edits.removed);
  const weeks = useMemo(() => groupEntriesByWeekAndDay(placed, { timeZone, weekStartsOn, now }), [placed, timeZone, weekStartsOn, now]);
  const { hasOlder } = list;
  const emptyRange = list.empty?.label;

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
                <DayCard key={day.date} day={day} now={now} timeZone={timeZone} actions={actions} hold={hold} current={current} />
              ))}
            </div>
          ))}
          {emptyRange && <p className="text-center text-sm text-muted-foreground" role="status">Nothing tracked {emptyRange}.</p>}
          {hasOlder ? (
            <div className="flex flex-col items-center gap-2">
              <Button variant="outline" onClick={() => loadMore(now)} disabled={loading}>
                {loading ? "Loading…" : "Load more"}
              </Button>
              {problem && <p role="alert" className="text-center text-sm text-destructive">{problem}</p>}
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

type DayProps = { day: DayGroup<EntryView>; now: Date; timeZone: string; actions: RowActions } & Pick<ReturnType<typeof useHeldRows>, "hold" | "current">;

function DayCard({ day, now, timeZone, actions, hold, current }: DayProps) {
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
          <HoldableRow key={entry.id} id={entry.id} hold={hold}>
            <EntryRow entry={current.get(entry.id) ?? entry} timeZone={timeZone} actions={actions} />
          </HoldableRow>
        ))}
      </ul>
    </article>
  );
}
