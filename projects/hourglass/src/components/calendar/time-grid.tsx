"use client";

import { ArrowDown, ArrowUp, Minus, Plus } from "lucide-react";
import Link from "next/link";
import { useMemo, useRef } from "react";
import { Button } from "@/components/ui/button";
import { arrangeDay, minuteOfDay, type DayItem, type DayPart } from "@/lib/calendar/layout";
import type { CalendarView } from "@/lib/calendar/nav";
import { MIN_BLOCK_PX, pxPerMinute, SLOT_MINUTES, slotLabel, stepSlot, type Slot } from "@/lib/calendar/zoom";
import { cn } from "@/lib/utils";
import { DayColumn } from "./day-column";
import { DayHeader } from "./day-header";
import { HourGutter, HourLines } from "./hour-axis";
import type { CalendarEntry } from "./types";
import { HEADER_PX, useGridPosition, useViewport, type Viewport } from "./use-grid-scroll";
import { setSlot, useHydrated, useSlot } from "./use-zoom";

export type GridDay = { date: string; parts: DayPart<CalendarEntry>[] };

/** A lane narrower than this can't hold a readable word, so the rest fold into "+N". */
const MIN_LANE_PX = 48;
const EMPTY_WEEK_OPENS_AT = 7 * 60;
const BEFORE_NOW = 60;

const COLUMNS: Record<CalendarView, string> = {
  week: "grid-cols-[3.5rem_repeat(7,minmax(6.5rem,1fr))] max-sm:grid-cols-[3.5rem_repeat(7,calc((100cqw-3.5rem)/3))]",
  day: "grid-cols-[3.5rem_minmax(0,1fr)]",
};

/** The earlier of "an hour before now" (when today is shown) and the first entry that starts in the range. */
function openAt(days: GridDay[], today: string, nowMinute: number) {
  const starts = days.flatMap((d) => d.parts.filter((p) => p.showsDuration).map((p) => p.startMinute));
  if (days.some((d) => d.date === today)) starts.push(Math.max(0, nowMinute - BEFORE_NOW));
  return starts.length ? { minute: Math.min(...starts), exact: false } : { minute: EMPTY_WEEK_OPENS_AT, exact: true };
}

/**
 * − and + over the grid's top-left corner. They sit outside the scroller: the browser scrolls a scroller to a focused
 * button inside it, even a stuck one, which would throw the day strip back to Monday on a phone.
 */
function ZoomCorner({ slot }: { slot: Slot }) {
  const button = (direction: "in" | "out") => {
    const label = `Zoom ${direction}, rows are ${slotLabel(slot)}`;
    return (
      <Button
        type="button"
        variant="outline"
        size="icon-xs"
        aria-label={label}
        title={label}
        disabled={slot === SLOT_MINUTES.at(direction === "in" ? 0 : -1)}
        focusableWhenDisabled
        className="aria-disabled:opacity-50"
        onClick={() => setSlot(stepSlot(slot, direction))}
      >
        {direction === "in" ? <Plus /> : <Minus />}
      </Button>
    );
  };
  return (
    <div className="absolute top-px left-px z-30 flex h-14 w-14 items-center justify-center gap-1">
      {button("out")}
      {button("in")}
      <span role="status" className="sr-only">
        Rows are {slotLabel(slot)}
      </span>
    </div>
  );
}

type Box = { top: number; bottom: number; count: number };

const boxOf = (item: DayItem<CalendarEntry>, ppm: number): Box => {
  const top = item.startMinute * ppm;
  return { top, bottom: top + Math.max((item.endMinute - item.startMinute) * ppm, MIN_BLOCK_PX), count: item.kind === "entry" ? 1 : item.parts.length };
};

const total = (boxes: Box[]) => boxes.reduce((n, b) => n + b.count, 0);

function scrollToMinute(el: HTMLElement | null, top: number) {
  const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  el?.scrollTo({ top: Math.max(0, top - 8), behavior: smooth ? "smooth" : "auto" });
}

const CUE = "absolute left-1/2 z-30 -translate-x-1/2 rounded-full shadow-md";

/** "2 earlier" and "1 later": entries of the shown days that are scrolled out of sight. A click goes to the nearest. */
function OffscreenCues({ boxes, viewport, onGo }: { boxes: Box[]; viewport: Viewport; onGo: (top: number) => void }) {
  if (!viewport.height) return null;
  const above = boxes.filter((b) => b.bottom <= viewport.top + 8);
  const below = boxes.filter((b) => b.top >= viewport.top + viewport.height - HEADER_PX);
  return (
    <>
      {above.length > 0 && (
        <Button type="button" variant="outline" size="xs" className={cn(CUE, "top-16")} onClick={() => onGo(Math.max(...above.map((b) => b.top)))}>
          <ArrowUp aria-hidden />
          {total(above)} earlier
        </Button>
      )}
      {below.length > 0 && (
        <Button type="button" variant="outline" size="xs" className={cn(CUE, "bottom-2")} onClick={() => onGo(Math.min(...below.map((b) => b.top)))}>
          <ArrowDown aria-hidden />
          {total(below)} later
        </Button>
      )}
    </>
  );
}

function EmptyOverlay({ view }: { view: CalendarView }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-14 bottom-0 z-20 flex items-center justify-center p-4">
      <p data-testid="calendar-empty" role="status" className="pointer-events-auto rounded-lg border bg-popover px-4 py-3 text-center text-sm text-muted-foreground shadow-md">
        No time tracked this {view}.{" "}
        <Link href="/tracker" className="rounded-sm font-medium text-primary underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Track time
        </Link>
      </p>
    </div>
  );
}

type Props = {
  view: CalendarView;
  days: GridDay[];
  totals: ReadonlyMap<string, number>;
  today: string;
  now: Date;
  timeZone: string;
  /** Another range is on its way. */
  busy: boolean;
  onOpen: (entry: CalendarEntry) => void;
  onCreate: (date: string, startMinute: number, minutes: number) => void;
};

/**
 * The hour rows and one column per day, with day totals on top. It fills the space it is given and is the page's only
 * scroller. Its body shows once the browser has the stored zoom and has scrolled, so nothing jumps.
 */
export function TimeGrid({ view, days, totals, today, now, timeZone, busy, onOpen, onCreate }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  const ready = useHydrated();
  const slot = useSlot();
  const ppm = pxPerMinute(slot);
  const [viewport, measure] = useViewport(scroller, ready, days.length);
  const nowMinute = minuteOfDay(now, timeZone);
  const maxColumns = view === "week" && viewport.columnWidth ? Math.floor(viewport.columnWidth / MIN_LANE_PX) : Infinity;
  const columns = useMemo(() => days.map((d) => arrangeDay(d.parts, { minMinutes: MIN_BLOCK_PX / ppm, maxColumns })), [days, ppm, maxColumns]);
  const trackTop = useGridPosition(scroller, { ready, range: `${view}:${days[0]!.date}`, ppm, open: openAt(days, today, nowMinute), today });
  const boxes = columns.flat().map((item) => boxOf(item, ppm));

  return (
    <div className="relative min-h-80 flex-1">
      <ZoomCorner slot={slot} />
      <div
        ref={scroller}
        data-testid="calendar-scroll"
        data-ux="time-grid"
        aria-busy={busy || undefined}
        onScroll={() => {
          measure();
          trackTop();
        }}
        className={cn(
          "@container absolute inset-0 isolate overflow-auto overscroll-contain rounded-lg border bg-card shadow-xs transition-opacity duration-(--duration-base) max-sm:snap-x max-sm:snap-mandatory",
          busy && "opacity-60",
        )}
      >
        {/* As wide as its columns, else the sticky corner and hours let go partway along the day strip. */}
        <div className={cn("grid min-w-max", COLUMNS[view])}>
          <div data-testid="calendar-corner" className="sticky top-0 left-0 z-30 h-14 border-r border-b bg-card" style={{ gridRow: 1, gridColumn: 1 }} />
          {days.map(({ date }, i) => (
            <DayHeader key={date} date={date} column={i + 2} linked={view === "week"} today={date === today} total={totals.get(date) ?? 0} />
          ))}
          <div className={cn("contents", !ready && "[&>*]:invisible")}>
            <HourGutter slot={slot} />
            <HourLines slot={slot} />
            {days.map(({ date }, i) => (
              <DayColumn
                key={date}
                date={date}
                column={i + 2}
                items={columns[i]!}
                nowMinute={date === today ? nowMinute : null}
                ppm={ppm}
                width={viewport.columnWidth}
                slot={slot}
                now={now}
                timeZone={timeZone}
                onOpen={onOpen}
                onCreate={(d, start) => onCreate(d, start, slot)}
              />
            ))}
          </div>
        </div>
      </div>
      {days.every((d) => d.parts.length === 0) && <EmptyOverlay view={view} />}
      {ready && <OffscreenCues boxes={boxes} viewport={viewport} onGo={(top) => scrollToMinute(scroller.current, top)} />}
    </div>
  );
}
