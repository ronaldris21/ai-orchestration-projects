"use client";

import { Minus, Plus } from "lucide-react";
import Link from "next/link";
import { useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { layoutDay, minuteOfDay, openingMinute, type DayItem } from "@/lib/calendar/layout";
import { calendarHref, SLOT_MINUTES, type CalendarView, type SlotMinutes } from "@/lib/calendar/nav";
import { useFormat } from "@/lib/format/provider";
import { entryDurationSeconds, localDate } from "@/lib/time";
import { cn } from "@/lib/utils";
import { EntryBlock, HEADER_PX, MIN_BLOCK_PX, SLOT_PX } from "./entry-block";
import { EntryGroup } from "./entry-group";
import { IconTip } from "./icon-tip";
import { OffscreenCues } from "./offscreen-cues";
import type { CalendarEntry } from "./types";

/** A side-by-side lane narrower than this can't be read, so the rest are listed in a chip. */
const MIN_LANE_PX = 48;
const DAY_MINUTES = 1440;
const HOUR_LABELS = Array.from({ length: 25 }, (_, h) => `${h % 12 === 0 ? 12 : h % 12} ${h % 24 < 12 ? "AM" : "PM"}`);
const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });
const WEEKDAY_LONG = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const noon = (date: string) => new Date(`${date}T12:00:00Z`);

type Day = { date: string; items: DayItem<CalendarEntry>[] };

type Props = {
  view: CalendarView;
  dates: string[];
  entries: CalendarEntry[];
  totals: ReadonlyMap<string, number>;
  totalSeconds: number;
  now: Date;
  timeZone: string;
  slot: SlotMinutes;
  onSlot: (slot: SlotMinutes) => void;
  onOpen: (entry: CalendarEntry) => void;
  onCreate: (date: string, startMinute: number, minutes: number) => void;
};

/** How many readable lanes fit in a day column, from the width of the first day header. */
function useLaneLimit() {
  const [limit, setLimit] = useState(Infinity);
  const header = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = header.current;
    if (!el) return;
    const measure = () => setLimit(Math.max(1, Math.floor(el.offsetWidth / MIN_LANE_PX)));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { limit, header };
}

/**
 * Keeps the grid where the user is looking: it opens at what matters (and again when the range changes), and a zoom keeps
 * the minute in the middle of the screen where it was.
 */
function useGridScroll(rangeKey: string, pxPerMinute: number, opening: () => { minute: number; dayIndex: number }) {
  const scroller = useRef<HTMLDivElement>(null);
  const middle = useRef(0);
  const scale = useRef(pxPerMinute);
  const half = (el: HTMLElement) => (el.clientHeight - HEADER_PX) / 2;
  const remember = () => {
    const el = scroller.current;
    if (el) middle.current = (el.scrollTop + half(el)) / scale.current;
  };
  const open = useEffectEvent(() => {
    const el = scroller.current;
    if (!el) return;
    const { minute, dayIndex } = opening();
    el.scrollTop = minute * scale.current;
    // Only a narrow screen scrolls sideways: show the day before today, today and the day after.
    const column = el.querySelector<HTMLElement>("[data-ux=day-header]")?.offsetWidth ?? 0;
    el.scrollLeft = Math.max(0, dayIndex - 1) * column;
    // From here the page is hydrated and the grid stays put: what a browser test waits for.
    el.dataset.opened = rangeKey;
    remember();
  });
  useLayoutEffect(() => {
    open();
  }, [rangeKey]);
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el || scale.current === pxPerMinute) return;
    scale.current = pxPerMinute;
    el.scrollTop = middle.current * pxPerMinute - half(el);
  }, [pxPerMinute]);
  return { scroller, onScroll: remember };
}

/**
 * One scroll container holding the day headers, the hour gutter and a column per day. A row is one slot, so the zoom is the
 * slot size; on a narrow screen the week is a strip of days that snaps, three at a time.
 */
export function TimeGrid({ view, dates, entries, totals, totalSeconds, now, timeZone, slot, onSlot, onOpen, onCreate }: Props) {
  const pxPerMinute = SLOT_PX / slot;
  const minMinutes = MIN_BLOCK_PX / pxPerMinute;
  const { limit, header } = useLaneLimit();
  const days = useMemo<Day[]>(
    () => dates.map((date) => ({ date, items: layoutDay(entries, date, { timeZone, now, minMinutes, maxColumns: limit }) })),
    [dates, entries, timeZone, now, minMinutes, limit],
  );
  const today = localDate(now, timeZone);
  const nowMinute = minuteOfDay(now, timeZone);
  const { scroller, onScroll } = useGridScroll(`${view}:${dates[0]}`, pxPerMinute, () => ({ minute: openingMinute(days, today, nowMinute), dayIndex: dates.indexOf(today) }));
  const items = days.flatMap((d) => d.items);
  const height = Math.max(DAY_MINUTES * pxPerMinute, ...items.map((i) => i.startMinute * pxPerMinute + MIN_BLOCK_PX));

  return (
    <div className="@container relative min-h-80 flex-1">
      <div
        ref={scroller}
        onScroll={onScroll}
        data-testid="calendar-scroll"
        data-ux="time-grid"
        className="absolute inset-0 snap-x snap-mandatory scroll-pl-14 overflow-auto overscroll-contain rounded-lg border bg-card shadow-xs"
      >
        <div
          className={cn("grid min-h-full", view === "week" ? "[--col-min:calc((100cqw-3.5rem-2px)/3)] @[640px]:[--col-min:6rem]" : "[--col-min:0px]")}
          style={{ gridTemplateColumns: `3.5rem repeat(${days.length}, minmax(var(--col-min), 1fr))`, gridTemplateRows: `${HEADER_PX}px minmax(${height}px, 1fr)` }}
        >
          <Corner slot={slot} onSlot={onSlot} totalSeconds={totalSeconds} onAdd={() => onCreate(dates.includes(today) ? today : dates[0]!, Math.min(23, Math.floor(nowMinute / 60)) * 60, 60)} />
          {days.map(({ date }, i) => (
            <DayHeader key={date} ref={i === 0 ? header : undefined} date={date} slot={slot} linked={view === "week"} today={date === today} last={i === days.length - 1} total={totals.get(date) ?? 0} />
          ))}
          <HourGutter slot={slot} />
          <GridLines slot={slot} />
          {days.map(({ date, items }, i) => (
            <DayColumn
              key={date}
              index={i}
              date={date}
              items={items}
              today={date === today}
              last={i === days.length - 1}
              nowMinute={nowMinute}
              now={now}
              slot={slot}
              onOpen={onOpen}
              onCreate={onCreate}
            />
          ))}
        </div>
      </div>
      <OffscreenCues scroller={scroller} items={items} pxPerMinute={pxPerMinute} />
      {items.length === 0 && <EmptyRange view={view} />}
    </div>
  );
}

function EmptyRange({ view }: { view: CalendarView }) {
  return (
    <div className="pointer-events-none absolute inset-x-0 top-1/3 z-40 flex justify-center px-4">
      <p data-testid="calendar-empty" role="status" className="pointer-events-auto rounded-lg border bg-popover px-4 py-3 text-center text-sm text-muted-foreground shadow-md">
        No time tracked this {view}.{" "}
        <Link href="/tracker" className="inline-block rounded-sm py-1 font-medium text-primary underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Track time
        </Link>
      </p>
    </div>
  );
}

function Corner({ slot, onSlot, totalSeconds, onAdd }: { slot: SlotMinutes; onSlot: (slot: SlotMinutes) => void; totalSeconds: number; onAdd: () => void }) {
  const fmt = useFormat();
  const at = SLOT_MINUTES.indexOf(slot);
  const steps = [
    { name: "Zoom out", next: SLOT_MINUTES[at + 1], Icon: Minus },
    { name: "Zoom in", next: SLOT_MINUTES[at - 1], Icon: Plus },
  ];
  return (
    <div className="sticky top-0 left-0 z-30 flex flex-col items-center justify-center gap-0.5 border-r border-b bg-card" style={{ gridColumn: 1, gridRow: 1 }}>
      <div className="flex gap-0.5">
        {steps.map(({ name, next, Icon }) => (
          <IconTip key={name} label={`${name} (${slot} min slots)`}>
            <Button variant="outline" size="icon-xs" aria-label={name} disabled={next === undefined} onClick={() => next && onSlot(next)}>
              <Icon aria-hidden />
            </Button>
          </IconTip>
        ))}
      </div>
      <span className="text-xs font-semibold tabular-nums sm:hidden">{fmt.duration(totalSeconds)}</span>
      <span aria-live="polite" className="sr-only">
        {slot} minute slots
      </span>
      {/* The wrapper is what is hidden: the button keeps its own size, and shows when the keyboard reaches it. */}
      <div className="sr-only focus-within:not-sr-only focus-within:absolute focus-within:top-full focus-within:left-1 focus-within:z-40 focus-within:mt-1">
        <Button size="xs" onClick={onAdd}>
          Add entry
        </Button>
      </div>
    </div>
  );
}

type HeaderProps = { ref?: React.Ref<HTMLDivElement>; date: string; slot: SlotMinutes; linked: boolean; today: boolean; last: boolean; total: number };

function DayHeader({ ref, date, slot, linked, today, last, total }: HeaderProps) {
  const fmt = useFormat();
  return (
    <div
      ref={ref}
      data-testid="calendar-day-header"
      data-ux="day-header"
      data-date={date}
      aria-current={today ? "date" : undefined}
      className={cn("sticky top-0 z-20 flex min-w-0 snap-start flex-col justify-center gap-0.5 border-b bg-card px-2", !last && "border-r", today && "border-t-2 border-t-primary")}
      style={{ gridRow: 1 }}
    >
      <DayName date={date} slot={slot} linked={linked} today={today} />
      <p className="truncate text-xs text-muted-foreground">
        <span className="sr-only">Total </span>
        <span data-testid="calendar-day-total" className={cn("tabular-nums", total > 0 && "font-semibold text-foreground")}>
          {fmt.duration(total)}
        </span>
      </p>
    </div>
  );
}

function DayName({ date, slot, linked, today }: { date: string; slot: SlotMinutes; linked: boolean; today: boolean }) {
  const weekday = WEEKDAY.format(noon(date));
  const day = Number(date.slice(8));
  const name = (
    <>
      <span className="text-muted-foreground">{weekday}</span>{" "}
      <span className={cn("font-semibold tabular-nums", today && "rounded-full bg-primary px-1.5 text-primary-foreground")}>{day}</span>
    </>
  );
  if (!linked) return <p className="flex items-baseline gap-1.5 text-sm">{name}</p>;
  return (
    <Link
      href={calendarHref("day", date, slot)}
      // The name starts with what is on screen ("Tue 10"), so saying it works (WCAG 2.5.3).
      aria-label={`${weekday} ${day}, show ${WEEKDAY_LONG.format(noon(date))}`}
      className="-mx-1 -my-0.5 flex items-baseline gap-1.5 self-start rounded-sm px-1 py-0.5 text-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
    >
      {name}
    </Link>
  );
}

function HourGutter({ slot }: { slot: SlotMinutes }) {
  const step = Math.min(slot, 60);
  const minutes = Array.from({ length: DAY_MINUTES / step }, (_, i) => i * step).filter((m) => m % 60 !== 0);
  return (
    <div className="sticky left-0 z-10 border-r bg-card" style={{ gridColumn: 1, gridRow: 2 }} aria-hidden>
      {HOUR_LABELS.map((label, h) => (
        <span
          key={h}
          data-testid="calendar-hour-label"
          className={cn("absolute right-2 text-xs text-muted-foreground tabular-nums", h === HOUR_LABELS.length - 1 ? "-translate-y-full" : "translate-y-0.5")}
          style={{ top: (h * 60 * SLOT_PX) / slot }}
        >
          {label}
        </span>
      ))}
      {minutes.map((m) => (
        <span key={m} className="absolute right-2 translate-y-0.5 text-xs text-muted-foreground tabular-nums" style={{ top: (m * SLOT_PX) / slot }}>
          :{String(m % 60).padStart(2, "0")}
        </span>
      ))}
    </div>
  );
}

/** Solid lines on the hours, dashed ones between them, drawn once across all the day columns. */
function GridLines({ slot }: { slot: SlotMinutes }) {
  const step = Math.min(slot, 60);
  return (
    <div aria-hidden className="pointer-events-none relative" style={{ gridColumn: "2 / -1", gridRow: 2 }}>
      {Array.from({ length: DAY_MINUTES / step }, (_, i) => (i + 1) * step).map((m) => (
        <div key={m} className={cn("absolute inset-x-0 border-t", m % 60 !== 0 && "border-dashed")} style={{ top: (m * SLOT_PX) / slot - 1 }} />
      ))}
    </div>
  );
}

type ColumnProps = {
  index: number;
  date: string;
  items: DayItem<CalendarEntry>[];
  today: boolean;
  last: boolean;
  nowMinute: number;
} & Pick<Props, "now" | "slot" | "onOpen" | "onCreate">;

function DayColumn({ index, date, items, today, last, nowMinute, now, slot, onOpen, onCreate }: ColumnProps) {
  const pxPerMinute = SLOT_PX / slot;
  // A click on empty grid starts an entry at the slot under the pointer (at most an hour wide, so 2-hour zoom stays precise).
  const createAt = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    const snap = Math.min(slot, 60);
    const minute = (e.clientY - e.currentTarget.getBoundingClientRect().top) / pxPerMinute;
    const start = Math.max(0, Math.min(DAY_MINUTES - snap, Math.floor(minute / snap) * snap));
    // A slot that ends at midnight ends on the next day, which the form says.
    onCreate(date, start, Math.max(snap, 15));
  };
  return (
    <div
      data-testid="calendar-day-column"
      data-date={date}
      role="group"
      aria-label={WEEKDAY_LONG.format(noon(date))}
      onClick={createAt}
      className={cn("relative isolate min-w-0 cursor-cell", !last && "border-r", today && "bg-accent/40")}
      style={{ gridColumn: index + 2, gridRow: 2 }}
    >
      {today && <NowLine top={nowMinute * pxPerMinute} />}
      {items.map((item) => (
        <Placed key={item.kind === "entry" ? `${item.entry.id}:${date}` : `${item.reason}:${item.parts[0]!.entry.id}`} item={item} now={now} pxPerMinute={pxPerMinute} onOpen={onOpen} />
      ))}
    </div>
  );
}

/** An item in its place: top and height are its minutes; only the 24px minimum makes a box taller than its time. */
function Placed({ item, now, pxPerMinute, onOpen }: { item: DayItem<CalendarEntry>; now: Date; pxPerMinute: number; onOpen: (entry: CalendarEntry) => void }) {
  const real = (item.endMinute - item.startMinute) * pxPerMinute;
  const height = Math.max(real, MIN_BLOCK_PX);
  const covered = item.coveredMinutes * pxPerMinute;
  return (
    <div
      className="absolute cursor-auto px-px"
      style={{
        top: item.startMinute * pxPerMinute,
        height,
        left: `${(item.column / item.columns) * 100}%`,
        width: `${(item.span / item.columns) * 100}%`,
        // A box taller than its time stays above the one it reaches into.
        zIndex: real < MIN_BLOCK_PX ? 2 : 1,
      }}
    >
      {item.kind === "entry" ? (
        <EntryBlock block={item} seconds={item.entry.durationSeconds ?? entryDurationSeconds(item.entry, now)} height={height} covered={covered} onOpen={onOpen} />
      ) : (
        <EntryGroup group={item} now={now} height={height} covered={covered} onOpen={onOpen} />
      )}
    </div>
  );
}

/** Behind the blocks, so it never strikes through a title; the dot at its start stays on top. */
function NowLine({ top }: { top: number }) {
  return (
    <>
      <div data-testid="calendar-now-line" aria-hidden className="pointer-events-none absolute inset-x-0 h-0.5 bg-destructive" style={{ top: top - 1 }} />
      <span aria-hidden className="pointer-events-none absolute -left-1 z-10 size-2 rounded-full bg-destructive" style={{ top: top - 4 }} />
    </>
  );
}
