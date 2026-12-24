"use client";

import { ArrowDown, ArrowUp, Minus, Plus } from "lucide-react";
import Link from "next/link";
import { useMemo, useRef } from "react";
import { Button } from "@/components/ui/button";
import { arrange, MIN_BLOCK_PX, MIN_LANE_PX, minuteOfDay, type DayBlock, type Placed } from "@/lib/calendar/layout";
import type { CalendarView } from "@/lib/calendar/nav";
import { openMinute } from "@/lib/calendar/viewport";
import { clockLabel, lineStep, pxPerMinute, stepSlot, type Slot } from "@/lib/calendar/zoom";
import { localDate } from "@/lib/time";
import { cn } from "@/lib/utils";
import type { Draft } from "./create-entry-dialog";
import { DayColumn } from "./day-column";
import { DayHeader } from "./day-header";
import type { CalendarEntry } from "./types";
import { useGridViewport } from "./use-grid-viewport";

export type DayBlocks = { date: string; blocks: DayBlock<CalendarEntry>[] };

type Props = {
  view: CalendarView;
  days: DayBlocks[];
  totals: ReadonlyMap<string, number>;
  now: Date;
  timeZone: string;
  slot: Slot;
  onSlot: (slot: Slot) => void;
  onOpen: (entry: CalendarEntry) => void;
  onCreate: (draft: Draft) => void;
};

/** Lanes to assume before the columns are measured. */
const UNMEASURED_LANES: Record<CalendarView, number> = { week: 3, day: 12 };

/** A week on a narrow screen shows three days at a time and snaps to them; a wide one shows all seven. */
const COLUMNS: Record<CalendarView, string> = {
  week: "w-max grid-cols-[4rem_repeat(7,calc((100cqw-4rem)/3))] @[44rem]:w-full @[44rem]:grid-cols-[4rem_repeat(7,minmax(0,1fr))]",
  day: "w-full grid-cols-[4rem_minmax(0,1fr)]",
};

/** What is drawn in each day column, and the boxes the off-screen cues count. */
function usePlaced(days: DayBlocks[], ppm: number, maxLanes: number) {
  return useMemo(() => {
    const placed: Placed<CalendarEntry>[][] = days.map((d) => arrange(d.blocks, { minMinutes: MIN_BLOCK_PX / ppm, maxLanes }));
    const spans = placed.flatMap((items, day) =>
      items.map((i) => ({ day, top: i.startMinute * ppm, bottom: Math.max(i.endMinute * ppm, i.startMinute * ppm + MIN_BLOCK_PX), count: i.kind === "stack" ? i.blocks.length : 1 })),
    );
    return { placed, spans };
  }, [days, ppm, maxLanes]);
}

/** The slot lines behind every column: solid on the hour, dashed between hours. */
function GridLines({ slot }: { slot: Slot }) {
  const ppm = pxPerMinute(slot);
  const step = lineStep(slot);
  return (
    <div aria-hidden className="pointer-events-none relative col-start-2 -col-end-1 row-start-2" style={{ height: 1440 * ppm }}>
      {Array.from({ length: 1440 / step }, (_, i) => i * step).map((minute) => (
        <div key={minute} className={cn("absolute inset-x-0 border-t", minute % 60 === 0 ? "border-input/40" : "border-dashed border-input/30")} style={{ top: minute * ppm }} />
      ))}
    </div>
  );
}

function HourGutter({ slot }: { slot: Slot }) {
  const ppm = pxPerMinute(slot);
  const last = 1440 / slot;
  return (
    <div className="sticky left-0 z-10 col-start-1 row-start-2 border-r bg-card" style={{ height: 1440 * ppm }} aria-hidden>
      {Array.from({ length: last + 1 }, (_, i) => i * slot).map((minute) => (
        <span
          key={minute}
          data-testid="calendar-hour-label"
          className={cn("absolute right-2 text-xs whitespace-nowrap text-muted-foreground tabular-nums", minute === 1440 ? "-translate-y-full" : minute === 0 ? "translate-y-0" : "-translate-y-1/2")}
          style={{ top: minute * ppm }}
        >
          {clockLabel(minute)}
        </span>
      ))}
    </div>
  );
}

function ZoomControls({ slot, onSlot }: { slot: Slot; onSlot: (slot: Slot) => void }) {
  const zoom = (label: string, direction: 1 | -1, icon: React.ReactNode) => (
    <Button type="button" variant="ghost" size="icon-sm" aria-label={label} title={label} disabled={stepSlot(slot, direction) === slot} focusableWhenDisabled onClick={() => onSlot(stepSlot(slot, direction))} className="data-disabled:opacity-40">
      {icon}
    </Button>
  );
  return (
    <div role="group" aria-label="Zoom" className="sticky top-0 left-0 z-30 col-start-1 row-start-1 flex h-14 items-center justify-center border-r border-b bg-card">
      {zoom("Zoom out", 1, <Minus />)}
      {zoom("Zoom in", -1, <Plus />)}
    </div>
  );
}

/** How many entries are above or below the window. It is a strip of the hour gutter, so it never covers an entry. */
function Cue({ count, direction, onClick }: { count: number; direction: -1 | 1; onClick: () => void }) {
  if (count === 0) return null;
  const label = `${count} ${direction < 0 ? "earlier" : "later"}`;
  return (
    <Button type="button" variant="outline" size="sm" aria-label={label} title={label} onClick={onClick} className={cn("absolute left-0 z-30 w-16 gap-1 rounded-none border-0 border-r border-border px-0 font-semibold text-primary tabular-nums", direction < 0 ? "top-14 border-b" : "bottom-0 border-t")}>
      {direction < 0 ? <ArrowUp /> : <ArrowDown />}
      {count}
    </Button>
  );
}

function EmptyOverlay({ view }: { view: CalendarView }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-1/3 z-20 flex justify-center px-4">
      <div className="pointer-events-auto flex flex-col items-center gap-1 rounded-lg border bg-popover px-6 py-4 text-center text-popover-foreground shadow-md">
        <p data-testid="calendar-empty" role="status" className="text-sm font-medium">
          No time tracked this {view}.{" "}
          <Link href="/tracker" className="rounded-sm text-primary underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring">
            Track time
          </Link>
        </p>
        <p className="text-xs text-muted-foreground">Or click a time in the grid to add an entry.</p>
      </div>
    </div>
  );
}

/**
 * The time grid: sticky day headers with their totals, the hour gutter with the zoom buttons, and one column per day. It
 * is the page's only scroller, fills the space under the toolbar, and opens on the current time or the first entry.
 */
export function TimeGrid({ view, days, totals, now, timeZone, slot, onSlot, onOpen, onCreate }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const ppm = pxPerMinute(slot);
  const today = localDate(now, timeZone);
  const todayIndex = days.findIndex((d) => d.date === today);
  const nowMinute = minuteOfDay(now, timeZone);
  const viewport = useGridViewport(scroller, {
    rangeKey: `${view}:${days[0]!.date}`,
    ppm,
    openAt: openMinute(days.flatMap((d) => d.blocks), todayIndex >= 0 ? nowMinute : null),
    focusDay: todayIndex,
  });
  const maxLanes = viewport.columnWidth ? Math.floor(viewport.columnWidth / MIN_LANE_PX) : UNMEASURED_LANES[view];
  const { placed, spans } = usePlaced(days, ppm, maxLanes);
  const hidden = viewport.hidden(spans);

  return (
    <div className="@container relative flex min-h-64 flex-1 flex-col overflow-hidden rounded-lg border bg-card shadow-xs">
      <div ref={scroller} onScroll={viewport.onScroll} data-testid="calendar-scroll" data-ux="time-grid" className={cn("group/grid min-h-0 flex-1 overflow-auto", view === "week" && "snap-x snap-mandatory scroll-pl-16 @[44rem]:snap-none")}>
        <div className={cn("grid", COLUMNS[view])}>
          <ZoomControls slot={slot} onSlot={onSlot} />
          {days.map(({ date }, i) => (
            <DayHeader key={date} index={i} date={date} slot={slot} linked={view === "week"} today={date === today} total={totals.get(date) ?? 0} onAdd={() => onCreate({ date, minute: null })} />
          ))}
          <HourGutter slot={slot} />
          <GridLines slot={slot} />
          {days.map(({ date }, i) => (
            <DayColumn
              key={date}
              index={i}
              date={date}
              items={placed[i]!}
              slot={slot}
              now={now}
              nowMinute={date === today ? nowMinute : null}
              timeZone={timeZone}
              onOpen={onOpen}
              onCreate={onCreate}
            />
          ))}
        </div>
      </div>
      {spans.length === 0 && <EmptyOverlay view={view} />}
      <Cue count={hidden.above} direction={-1} onClick={() => viewport.reveal(spans, -1)} />
      <Cue count={hidden.below} direction={1} onClick={() => viewport.reveal(spans, 1)} />
    </div>
  );
}
