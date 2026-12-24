"use client";

import { Plus, ZoomIn, ZoomOut } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { minuteOfDay, openMinute } from "@/lib/calendar/layout";
import { calendarHref, type CalendarView } from "@/lib/calendar/nav";
import { PX_PER_MINUTE, slotLabel, stepSlot, type Slot } from "@/lib/calendar/zoom";
import type { Formatter } from "@/lib/format";
import { useFormat } from "@/lib/format/provider";
import { formatClock, localDate } from "@/lib/time";
import { cn } from "@/lib/utils";
import { DayColumn } from "./day-column";
import { DayHeader } from "./day-header";
import type { CalendarDay, CalendarEntry, NewSlot } from "./types";
import { useGridView } from "./use-grid-view";

const DAY_MINUTES = 24 * 60;
/** A full tally bar is a working day, or the busiest day on screen when that is longer. */
const WORKDAY_SECONDS = 8 * 3600;

type Props = {
  view: CalendarView;
  days: CalendarDay[];
  now: Date;
  timeZone: string;
  slot: Slot;
  /** The next range is on its way. */
  busy: boolean;
  onSlot: (slot: Slot) => void;
  onOpen: (entry: CalendarEntry) => void;
  onCreate: (slot: NewSlot) => void;
};

/** The one scroll area of the page: sticky day headers, a sticky time axis with the zoom on it, and a column per day. */
export function TimeGrid({ view, days, now, timeZone, slot, busy, onSlot, onOpen, onCreate }: Props) {
  const ppm = PX_PER_MINUTE[slot];
  const today = localDate(now, timeZone);
  const todayIndex = days.findIndex((d) => d.date === today);
  const nowMinute = todayIndex === -1 ? null : minuteOfDay(now, timeZone);
  const openAt = openMinute(days.flatMap((d) => d.blocks), nowMinute);
  const rangeKey = `${view}:${days[0]!.date}`;
  const { scroller, onScroll, visible, maxLanes, reveal } = useGridView({ rangeKey, openAt, todayIndex, pxPerMinute: ppm });
  const scale = Math.max(WORKDAY_SECONDS, ...days.map((d) => d.total));
  const addOn = todayIndex === -1 ? days[0]!.date : today;
  // Each day is at least a third of a narrow grid (the 3-day strip) and an equal share of a wide one.
  const columns = `3.5rem repeat(${days.length}, minmax(max(calc((100cqw - 3.5rem) / ${days.length} - 1px), min(calc((100cqw - 3.5rem) / 3 - 1px), 6.5rem)), 1fr))`;

  return (
    <div
      ref={scroller}
      onScroll={onScroll}
      data-testid="calendar-scroll"
      data-ux="time-grid"
      aria-busy={busy || undefined}
      className={cn("@container size-full snap-x snap-mandatory scroll-pl-14 overflow-auto rounded-lg border bg-card shadow-xs transition-opacity duration-(--duration-base)", busy && "opacity-60 delay-150")}
    >
      <div className="grid" style={{ gridTemplateColumns: columns }}>
        <Corner slot={slot} onSlot={onSlot} onAdd={() => onCreate({ date: addOn, start: 9 * 60, end: 10 * 60 })} />
        {days.map((day) => (
          <DayHeader key={day.date} day={day} today={day.date === today} scale={scale} href={view === "week" ? calendarHref("day", day.date, slot) : null} />
        ))}
        <TimeGutter slot={slot} nowMinute={nowMinute} />
        <GridLines slot={slot} />
        {days.map((day, i) => (
          <div key={day.date} className="row-start-2 animate-in duration-200 fade-in" style={{ gridColumnStart: i + 2 }}>
            <DayColumn
              day={day}
              slot={slot}
              maxLanes={maxLanes}
              visible={visible}
              today={day.date === today}
              nowMinute={day.date === today ? nowMinute : null}
              now={now}
              onOpen={onOpen}
              onCreate={onCreate}
              onReveal={reveal}
            />
          </div>
        ))}
      </div>
    </div>
  );
}

/** The empty-range notice, over the grid so that nothing moves when it comes and goes. */
export function EmptyRange({ view }: { view: CalendarView }) {
  return (
    <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center p-4">
      <div role="status" className="pointer-events-auto flex flex-col items-center gap-1 rounded-lg border bg-popover px-6 py-4 text-center text-sm text-popover-foreground shadow-md">
        <p data-testid="calendar-empty" className="font-medium">
          No time tracked this {view}.{" "}
          <Link href="/tracker" className="rounded-sm text-primary underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Track time
          </Link>
        </p>
        <p className="text-muted-foreground">Or click a time in the grid to add an entry.</p>
      </div>
    </div>
  );
}

/** The corner above the time axis, where the axis's own controls live: zoom, and a keyboard way to add an entry. */
function Corner({ slot, onSlot, onAdd }: { slot: Slot; onSlot: (slot: Slot) => void; onAdd: () => void }) {
  const zoom = (direction: "in" | "out") => {
    const next = stepSlot(slot, direction);
    const Icon = direction === "in" ? ZoomIn : ZoomOut;
    return (
      <Button variant="ghost" size="icon-xs" aria-label={`Zoom ${direction}`} title={`Zoom ${direction}`} disabled={next === slot} focusableWhenDisabled onClick={() => onSlot(next)} className="aria-disabled:opacity-40 [&_svg]:!size-4">
        <Icon />
      </Button>
    );
  };
  return (
    <div className="sticky top-0 left-0 z-30 flex h-16 flex-col items-center justify-center gap-1 border-r border-b bg-card">
      <Button size="icon-xs" onClick={onAdd} aria-label="Add entry" className="sr-only focus-visible:not-sr-only focus-visible:absolute focus-visible:top-1 focus-visible:left-1 focus-visible:z-10 focus-visible:flex focus-visible:size-12 focus-visible:items-center focus-visible:justify-center">
        <Plus />
      </Button>
      <div className="flex gap-1">
        {zoom("out")}
        {zoom("in")}
      </div>
      <p aria-live="polite" className="text-xs text-muted-foreground tabular-nums">
        <span className="sr-only">Time scale </span>
        {slotLabel(slot)}
      </p>
    </div>
  );
}

/** The axis follows the user's clock, short: "9 AM" and "9:30", or "09:00" and "09:30". */
function axisLabels(fmt: Formatter) {
  const twelve = fmt.wallClock("13:00").endsWith("PM");
  const clock = (minute: number) => formatClock(minute % DAY_MINUTES);
  return {
    hour: (hour: number) => (twelve ? `${hour % 12 || 12} ${hour % 24 < 12 ? "AM" : "PM"}` : fmt.wallClock(clock(hour * 60))),
    sub: (minute: number) => fmt.wallClock(clock(minute), true),
  };
}

const steps = (step: number) => Array.from({ length: DAY_MINUTES / step + 1 }, (_, i) => i * step);

function TimeGutter({ slot, nowMinute }: { slot: Slot; nowMinute: number | null }) {
  const ppm = PX_PER_MINUTE[slot];
  const label = axisLabels(useFormat());
  // The current time takes the place of a label it would cover.
  const covered = (minute: number) => nowMinute !== null && Math.abs(minute - nowMinute) * ppm < 16;
  return (
    <div className="sticky left-0 z-10 row-start-2 border-r bg-card" style={{ height: DAY_MINUTES * ppm }} aria-hidden>
      {steps(Math.min(slot, 60)).map((minute) => {
        const hour = minute % 60 === 0;
        return (
          <span
            key={minute}
            data-testid={hour ? "calendar-hour-label" : "calendar-slot-label"}
            className={cn("absolute right-2 text-xs text-muted-foreground tabular-nums", minute === DAY_MINUTES ? "-translate-y-full" : "translate-y-0.5", covered(minute) && "invisible")}
            style={{ top: minute * ppm }}
          >
            {hour ? label.hour(minute / 60) : label.sub(minute)}
          </span>
        );
      })}
      {nowMinute !== null && (
        <span data-testid="calendar-now-time" className="absolute right-1 -translate-y-1/2 rounded-sm bg-primary px-1 text-xs font-semibold text-primary-foreground tabular-nums" style={{ top: nowMinute * ppm }}>
          {label.sub(Math.floor(nowMinute))}
        </span>
      )}
    </div>
  );
}

/** Solid on the hour, dashed between. One layer under all the columns. */
function GridLines({ slot }: { slot: Slot }) {
  const ppm = PX_PER_MINUTE[slot];
  return (
    <div aria-hidden className="pointer-events-none relative col-start-2 -col-end-1 row-start-2">
      {steps(Math.min(slot, 60)).map((minute) => (
        <div key={minute} data-testid="calendar-grid-line" className={cn("absolute inset-x-0 border-t", minute % 60 !== 0 && "border-dashed")} style={{ top: minute * ppm }} />
      ))}
    </div>
  );
}
