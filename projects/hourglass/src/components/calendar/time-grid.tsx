"use client";

import Link from "next/link";
import { useLayoutEffect, useRef } from "react";
import { minuteOfDay, type DayBlock } from "@/lib/calendar/layout";
import { calendarHref, type CalendarView } from "@/lib/calendar/nav";
import { useFormat } from "@/lib/format/provider";
import { entryDurationSeconds, localDate } from "@/lib/time";
import { cn } from "@/lib/utils";
import { EntryBlock, MINUTE_PX } from "./entry-block";
import type { CalendarEntry } from "./types";

const HOURS = 25;
const OPEN_AT_HOUR = 7;
const HOUR_LABELS = Array.from({ length: HOURS }, (_, h) => `${h % 12 === 0 ? 12 : h % 12} ${h % 24 < 12 ? "AM" : "PM"}`);
const GRID_LINES = "bg-[repeating-linear-gradient(to_bottom,transparent_0,transparent_59px,var(--border)_59px,var(--border)_60px)]";
const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });
const WEEKDAY_LONG = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const noon = (date: string) => new Date(`${date}T12:00:00Z`);

export type DayBlocks = { date: string; blocks: DayBlock<CalendarEntry>[] };

type Props = {
  view: CalendarView;
  days: DayBlocks[];
  totals: ReadonlyMap<string, number>;
  now: Date;
  timeZone: string;
  onOpen: (entry: CalendarEntry) => void;
};

/** The hour rows and one column per day, with day totals on top. It scrolls inside its card, and opens at 07:00. */
export function TimeGrid({ view, days, totals, now, timeZone, onOpen }: Props) {
  const scroller = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (scroller.current) scroller.current.scrollTop = OPEN_AT_HOUR * 60 * MINUTE_PX;
  }, []);
  const today = localDate(now, timeZone);
  const columns = view === "week" ? "minmax(6.5rem,1fr)" : "minmax(0,1fr)";

  return (
    <div
      ref={scroller}
      data-testid="calendar-scroll"
      data-ux="time-grid"
      className="relative h-[clamp(24rem,calc(100dvh-14rem),60rem)] overflow-auto rounded-lg border bg-card shadow-xs"
    >
      <div className="grid" style={{ gridTemplateColumns: `3.5rem repeat(${days.length}, ${columns})` }}>
        <div className="sticky top-0 left-0 z-30 border-r border-b bg-card" />
        {days.map(({ date }, i) => (
          <DayHeader key={date} date={date} linked={view === "week"} today={date === today} last={i === days.length - 1} total={totals.get(date) ?? 0} />
        ))}
        <HourGutter />
        {days.map(({ date, blocks }, i) => (
          <DayColumn key={date} date={date} blocks={blocks} today={date === today} last={i === days.length - 1} now={now} timeZone={timeZone} onOpen={onOpen} />
        ))}
      </div>
    </div>
  );
}

function DayHeader({ date, linked, today, last, total }: { date: string; linked: boolean; today: boolean; last: boolean; total: number }) {
  const fmt = useFormat();
  return (
    <div
      data-testid="calendar-day-header"
      data-ux="day-header"
      data-date={date}
      aria-current={today ? "date" : undefined}
      className={cn("sticky top-0 z-20 flex h-14 flex-col justify-center gap-0.5 border-b bg-card px-2", !last && "border-r")}
    >
      <DayName date={date} linked={linked} today={today} />
      <p className="text-xs text-muted-foreground">
        Total <span data-testid="calendar-day-total" className={cn("ml-0.5 font-semibold tabular-nums", total > 0 && "text-foreground")}>{fmt.duration(total)}</span>
      </p>
    </div>
  );
}

function DayName({ date, linked, today }: { date: string; linked: boolean; today: boolean }) {
  const name = (
    <>
      <span className="text-muted-foreground">{WEEKDAY.format(noon(date))}</span>
      <span className={cn("font-semibold tabular-nums", today && "rounded-full bg-primary px-1.5 text-primary-foreground")}>{Number(date.slice(8))}</span>
    </>
  );
  if (!linked) return <p className="flex items-baseline gap-1.5 text-sm">{name}</p>;
  return (
    <Link
      href={calendarHref("day", date)}
      aria-label={`Show ${WEEKDAY_LONG.format(noon(date))}`}
      className="-mx-1 -my-0.5 flex items-baseline gap-1.5 self-start rounded-sm px-1 py-0.5 text-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
    >
      {name}
    </Link>
  );
}

function HourGutter() {
  return (
    <div className="sticky left-0 z-10 border-r bg-card" style={{ height: 24 * 60 * MINUTE_PX }} aria-hidden>
      {HOUR_LABELS.map((label, h) => (
        <span
          key={h}
          data-testid="calendar-hour-label"
          className={cn("absolute right-2 text-xs text-muted-foreground tabular-nums", h === HOURS - 1 ? "-translate-y-full" : "translate-y-0.5")}
          style={{ top: h * 60 * MINUTE_PX }}
        >
          {label}
        </span>
      ))}
    </div>
  );
}

type ColumnProps = { date: string; blocks: DayBlock<CalendarEntry>[]; today: boolean; last: boolean; now: Date; timeZone: string; onOpen: (entry: CalendarEntry) => void };

function DayColumn({ date, blocks, today, last, now, timeZone, onOpen }: ColumnProps) {
  return (
    <div
      data-testid="calendar-day-column"
      data-date={date}
      role="group"
      aria-label={WEEKDAY_LONG.format(noon(date))}
      className={cn("relative isolate", !last && "border-r", GRID_LINES, today && "bg-accent/20")}
      style={{ height: 24 * 60 * MINUTE_PX }}
    >
      {blocks.map((block) => (
        <EntryBlock
          key={`${block.entry.id}:${date}`}
          block={block}
          seconds={block.entry.durationSeconds ?? entryDurationSeconds(block.entry, now)}
          onOpen={onOpen}
        />
      ))}
      {today && <NowLine minute={minuteOfDay(now, timeZone)} />}
    </div>
  );
}

function NowLine({ minute }: { minute: number }) {
  return (
    <div data-testid="calendar-now-line" aria-hidden className="pointer-events-none absolute inset-x-0 z-10 h-0.5 bg-destructive" style={{ top: minute * MINUTE_PX - 1 }}>
      <span className="absolute -top-[3px] -left-1 size-2 rounded-full bg-destructive" />
    </div>
  );
}
