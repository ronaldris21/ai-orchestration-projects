"use client";
import { memo, useMemo, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { addDays, dayLabel, formatDuration, groupEntriesByWeekAndDay, type DayGroup, type WeekStart } from "@/lib/time";
import { dateRangeLabel, weekLabel } from "./entry-labels";
import { EntryRow, type EntryView } from "./entry-row";

type Props = {
  /** The first page (current and previous week), refreshed by the server on every revalidation. */
  entries: EntryView[];
  /** First local date of that page. Older pages end where it starts. */
  oldestLoaded: string;
  /** False for a brand-new user, who sees the empty state instead. */
  showLoadMore: boolean;
  loadOlder: (before: string) => Promise<{ entries: EntryView[]; from: string }>;
  now: Date;
  timeZone: string;
  weekStartsOn: WeekStart;
};

/**
 * Weeks, then days, newest first. Holds no clock: the timer bar ticks on its own, so the list renders again only when
 * its entries change, and each day re-renders only when its own group does.
 */
export function EntryListView({ entries, oldestLoaded, showLoadMore, loadOlder, now, timeZone, weekStartsOn }: Props) {
  const [older, setOlder] = useState<{ entries: EntryView[]; from: string; emptyRange?: string }>({ entries: [], from: oldestLoaded });
  const [loading, startLoading] = useTransition();
  const weeks = useMemo(
    () => groupEntriesByWeekAndDay([...entries, ...older.entries], { timeZone, weekStartsOn, now }),
    [entries, older.entries, timeZone, weekStartsOn, now],
  );

  function loadMore() {
    const before = older.from;
    startLoading(async () => {
      const page = await loadOlder(before);
      setOlder((prev) => ({
        entries: [...prev.entries, ...page.entries],
        from: page.from,
        emptyRange: page.entries.length ? undefined : dateRangeLabel(page.from, addDays(before, -1), now, timeZone),
      }));
    });
  }

  if (weeks.length === 0 && !showLoadMore) {
    return (
      <div data-testid="entry-list-empty" className="rounded-lg border border-dashed bg-background p-10 text-center text-sm text-muted-foreground">
        Start your first timer above, or switch to manual mode
      </div>
    );
  }

  return (
    <section aria-label="Time entries" className="flex flex-col gap-8">
      {weeks.length === 0 && <p className="text-sm text-muted-foreground">Nothing tracked in the last two weeks.</p>}
      {weeks.map((week) => (
        <div key={week.weekStartDate} data-testid="entry-week" className="flex flex-col gap-3">
          <div className="flex items-baseline justify-between px-1">
            <h2 className="text-sm font-medium text-muted-foreground">{weekLabel(week.weekStartDate, now, timeZone, weekStartsOn)}</h2>
            <p className="text-sm text-muted-foreground">
              Week total <span data-testid="week-total" className="ml-1 text-base font-semibold text-foreground tabular-nums">{formatDuration(week.totalSeconds, "full")}</span>
            </p>
          </div>
          {week.days.map((day) => (
            <DayCard key={day.date} day={day} now={now} timeZone={timeZone} />
          ))}
        </div>
      ))}
      {older.emptyRange && <p className="text-center text-sm text-muted-foreground" role="status">Nothing tracked {older.emptyRange}.</p>}
      <div className="flex justify-center">
        <Button variant="outline" onClick={loadMore} disabled={loading}>
          {loading ? "Loading…" : "Load more"}
        </Button>
      </div>
    </section>
  );
}

const DayCard = memo(function DayCard({ day, now, timeZone }: { day: DayGroup<EntryView>; now: Date; timeZone: string }) {
  return (
    <article data-testid="entry-day" className="overflow-hidden rounded-lg border bg-card [contain-intrinsic-size:auto_12rem] [content-visibility:auto]">
      <header className="flex items-baseline justify-between border-b bg-muted/60 px-4 py-2">
        <h3 className="text-sm font-medium">{dayLabel(day.start, now, timeZone)}</h3>
        <p className="text-xs text-muted-foreground">
          Total <span data-testid="day-total" className="ml-1 text-sm font-semibold text-foreground tabular-nums">{formatDuration(day.totalSeconds, "full")}</span>
        </p>
      </header>
      <ul className="divide-y">
        {day.entries.map((entry) => (
          <EntryRow key={entry.id} entry={entry} timeZone={timeZone} />
        ))}
      </ul>
    </article>
  );
});
