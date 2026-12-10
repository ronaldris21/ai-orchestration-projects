"use client";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { addDays, dayLabel, formatDuration, groupEntriesByWeekAndDay, type DayGroup, type WeekStart } from "@/lib/time";
import { dateRangeLabel, weekLabel } from "./entry-labels";
import { applyEdits } from "./entry-edits";
import { EntryRow, type EntryView } from "./entry-row";
import { EntryToasts } from "./entry-toasts";
import { useTimerRunning } from "./timer-running";
import { useEntryActions, type RowActions } from "./use-entry-actions";

type Page = { entries: EntryView[]; from: string; hasOlder: boolean };

type Props = {
  firstPage: Page;
  loadOlder: (before: string) => Promise<{ ok: true; value: Page } | { ok: false }>;
  now: Date;
  timeZone: string;
  weekStartsOn: WeekStart;
};

export function EntryListView({ firstPage, loadOlder, now, timeZone, weekStartsOn }: Props) {
  const [older, setOlder] = useState<Page & { emptyRange?: string }>({ entries: [], from: firstPage.from, hasOlder: firstPage.hasOlder });
  const [loading, startLoading] = useTransition();
  const { showRunning, running, release } = useTimerRunning();
  const runningRef = useRef(running);
  useEffect(() => {
    runningRef.current = running;
  }, [running]);
  useEffect(() => {
    if (!runningRef.current) release();
  }, [firstPage, release]);
  const { edits, actions, toasts, dismiss } = useEntryActions();
  const weeks = useMemo(
    () => groupEntriesByWeekAndDay(applyEdits([...firstPage.entries, ...older.entries], edits), { timeZone, weekStartsOn, now }),
    [firstPage.entries, older.entries, edits, timeZone, weekStartsOn, now],
  );

  function loadMore() {
    const before = older.from;
    startLoading(async () => {
      const result = await loadOlder(before);
      if (!result.ok) return;
      const page = result.value;
      setOlder((prev) => ({
        entries: [...prev.entries, ...page.entries],
        from: page.from,
        hasOlder: page.hasOlder,
        emptyRange: page.entries.length ? undefined : dateRangeLabel(page.from, addDays(before, -1), now, timeZone),
      }));
    });
  }

  const empty = weeks.length === 0 && !older.hasOlder;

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
                <h2 className="text-base font-semibold">{weekLabel(week.weekStartDate, now, timeZone, weekStartsOn)}</h2>
                <p className="text-sm text-muted-foreground">
                  Week total <span data-testid="week-total" className="ml-1 text-sm font-semibold text-foreground tabular-nums">{formatDuration(week.totalSeconds, "full")}</span>
                </p>
              </div>
              {week.days.map((day) => (
                <DayCard key={day.date} day={day} now={now} timeZone={timeZone} actions={actions} />
              ))}
            </div>
          ))}
          {older.emptyRange && <p className="text-center text-sm text-muted-foreground" role="status">Nothing tracked {older.emptyRange}.</p>}
          {older.hasOlder ? (
            <div className="flex justify-center">
              <Button variant="outline" onClick={loadMore} disabled={loading}>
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
  return (
    <article data-testid="entry-day" className="overflow-hidden rounded-lg border bg-card shadow-xs [contain-intrinsic-size:auto_12rem] [content-visibility:auto]">
      <header className="flex h-10 items-center justify-between border-b bg-muted/50 px-4">
        <h3 className="text-sm font-medium">{dayLabel(day.start, now, timeZone)}</h3>
        <p className="text-xs text-muted-foreground">
          Total <span data-testid="day-total" className="ml-1 text-sm font-semibold text-foreground tabular-nums">{formatDuration(day.totalSeconds, "full")}</span>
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
