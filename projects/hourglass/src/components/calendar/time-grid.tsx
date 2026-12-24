"use client";

import type { CSSProperties } from "react";
import { minuteOfDay, type DayBlock } from "@/lib/calendar/layout";
import type { CalendarView } from "@/lib/calendar/nav";
import { offScreen, openMinute } from "@/lib/calendar/viewport";
import { MIN_BLOCK_PX, pxPerMinute, type Slot } from "@/lib/calendar/zoom";
import { useFormat } from "@/lib/format/provider";
import { localDate } from "@/lib/time";
import { cn } from "@/lib/utils";
import { DayColumn, slotAt } from "./day-column";
import { DayHeader } from "./day-header";
import { EmptyOverlay, OffScreenCues } from "./grid-overlays";
import { GridLines } from "./grid-lines";
import { HourGutter } from "./hour-gutter";
import type { CalendarEntry, Draft } from "./types";
import { useGridScroll } from "./use-grid-scroll";

export type DayBlocks = { date: string; blocks: DayBlock<CalendarEntry>[] };

type Props = {
  view: CalendarView;
  days: DayBlocks[];
  totals: ReadonlyMap<string, number>;
  total: number;
  slot: Slot;
  zoomReady: boolean;
  pending: boolean;
  now: Date;
  timeZone: string;
  onOpen: (entry: CalendarEntry) => void;
  onAdd: (draft: Draft) => void;
};

/** A 3-day window, the next day peeking, under 640px of grid; from there on the whole week shares the width. */
const COLUMNS = "[--col:calc((100cqw-3.5rem)/3.25)] @min-[40rem]:[--col:minmax(0,1fr)]";

/** The hour in which "Add" from a day header starts: now, or 09:00 on any other day. */
const headerStart = (date: string, today: string, nowMinute: number) => (date === today ? nowMinute - 60 : 9 * 60);

/**
 * The calendar's one scroller: sticky day headers, the hour gutter and a column per day. It fills the space it is given,
 * opens where the time is (CLK-242 brief 5) and says what is out of sight.
 */
export function TimeGrid({ view, days, totals, total, slot, zoomReady, pending, now, timeZone, onOpen, onAdd }: Props) {
  const today = localDate(now, timeZone);
  const nowMinute = minuteOfDay(now, timeZone);
  const focusDay = days.findIndex((d) => d.date === today);
  const blocks = days.map((d) => d.blocks);
  const { ref, scale, seen, onScroll, scrollTo } = useGridScroll({
    openKey: `${view}:${days[0]!.date}:${zoomReady}`,
    rowScale: pxPerMinute(slot),
    // On a grid line, so the top time label is not cut in half.
    openMinute: Math.floor(openMinute(blocks, focusDay >= 0 ? nowMinute : null) / slot) * slot,
    focusDay,
    days: days.length,
  });
  const off = offScreen(blocks, seen.top, seen.bottom, MIN_BLOCK_PX / scale);
  const addOn = (date: string) => onAdd(slotAt(date, headerStart(date, today, nowMinute), slot));
  const last = (i: number) => i === days.length - 1;

  return (
    <div className="relative min-h-0 flex-1">
      <div
        ref={ref}
        onScroll={onScroll}
        data-testid="calendar-scroll"
        data-opened={zoomReady || undefined}
        data-ux="time-grid"
        aria-busy={pending || undefined}
        // Blocks' words stick under the header, and under the "earlier" cue while it is there.
        style={{ "--stick": off.above > 0 ? "5.75rem" : "3.75rem" } as CSSProperties}
        className="@container absolute inset-0 snap-x snap-mandatory scroll-pt-14 scroll-pl-14 overflow-auto rounded-lg border bg-card shadow-xs"
      >
        <div
          className={cn("grid transition-opacity duration-(--duration-base)", view === "week" ? COLUMNS : "[--col:minmax(0,1fr)]", pending && "opacity-50 delay-100")}
          style={{ gridTemplateColumns: `3.5rem repeat(${days.length}, var(--col))` }}
        >
          <CornerCell label={view === "week" ? "Week" : "Day"} total={total} />
          {days.map(({ date }, i) => (
            <DayHeader key={date} date={date} column={i + 2} linked={view === "week"} today={date === today} last={last(i)} total={totals.get(date) ?? 0} onAdd={addOn} />
          ))}
          <HourGutter slot={slot} scale={scale} nowMinute={focusDay >= 0 ? nowMinute : null} />
          <GridLines slot={slot} scale={scale} days={days.length} />
          {days.map(({ date, blocks: dayBlocks }, i) => (
            <DayColumn
              key={date}
              date={date}
              column={i + 2}
              blocks={dayBlocks}
              slot={slot}
              scale={scale}
              width={seen.width}
              today={date === today}
              last={last(i)}
              nowMinute={date === today ? nowMinute : null}
              now={now}
              onOpen={onOpen}
              onAdd={onAdd}
            />
          ))}
        </div>
      </div>
      <OffScreenCues off={off} onGo={scrollTo} />
      {days.every((d) => d.blocks.length === 0) && <EmptyOverlay view={view} />}
    </div>
  );
}

/** Above the gutter. On a phone, where the toolbar has no room, it holds the range's total. */
function CornerCell({ label, total }: { label: string; total: number }) {
  const fmt = useFormat();
  return (
    <div className="sticky top-0 left-0 z-30 flex h-14 flex-col items-center justify-center border-r border-b bg-card" style={{ gridColumn: 1, gridRow: 1 }}>
      <span className="text-xs text-muted-foreground md:hidden">{label}</span>
      <span data-testid="calendar-corner-total" className="text-xs font-semibold tabular-nums md:hidden">
        {fmt.duration(total)}
      </span>
    </div>
  );
}
