"use client";

import { useRef } from "react";
import { formatCivil } from "@/lib/calendar/nav";
import type { DayItem } from "@/lib/calendar/layout";
import { cn } from "@/lib/utils";
import { EntryBlock } from "./entry-block";
import { StackBlock } from "./stack-block";
import type { CalendarEntry } from "./types";

const DAY_MINUTES = 1440;
/** Where "Add entry" from the keyboard starts. */
const KEYBOARD_START = 9 * 60;

export type ColumnProps = {
  date: string;
  column: number;
  items: DayItem<CalendarEntry>[];
  /** Minutes since midnight when this column is today, else null. */
  nowMinute: number | null;
  ppm: number;
  /** The column's width in px, 0 until measured. */
  width: number;
  slot: number;
  now: Date;
  timeZone: string;
  onOpen: (entry: CalendarEntry) => void;
  onCreate: (date: string, startMinute: number) => void;
};

/** A click on empty space asks for a new entry there. A click that only closes an open popover does not. */
function useSlotClick({ date, ppm, slot, onCreate }: Pick<ColumnProps, "date" | "ppm" | "slot" | "onCreate">) {
  const dismissing = useRef(false);
  return {
    onPointerDown: () => {
      dismissing.current = !!document.querySelector('[data-slot="popover-content"]');
    },
    onClick: (e: React.MouseEvent<HTMLDivElement>) => {
      if (e.target !== e.currentTarget || dismissing.current) return;
      const minute = (e.clientY - e.currentTarget.getBoundingClientRect().top) / ppm;
      onCreate(date, Math.min(Math.max(0, Math.floor(minute / slot) * slot), DAY_MINUTES - slot));
    },
  };
}

function NowLine({ top }: { top: number }) {
  return (
    <div data-testid="calendar-now-line" aria-hidden className="pointer-events-none absolute inset-x-0 h-0.5 bg-destructive" style={{ top }}>
      <span className="absolute -top-[3px] left-0 size-2 rounded-full bg-destructive" />
    </div>
  );
}

export function DayColumn(props: ColumnProps) {
  const { date, column, items, nowMinute, ppm, width, now, timeZone, onOpen, onCreate } = props;
  const click = useSlotClick(props);
  const day = formatCivil(date, "EEEE, MMMM d");
  return (
    <div
      data-testid="calendar-day-column"
      data-date={date}
      role="group"
      aria-label={day}
      className={cn("relative isolate min-w-0 cursor-cell border-r border-dashed last:border-r-0 max-sm:snap-start max-sm:scroll-ml-14", nowMinute !== null && "bg-accent/40")}
      style={{ height: DAY_MINUTES * ppm, gridRow: 2, gridColumn: column }}
      {...click}
    >
      <button
        type="button"
        className="sr-only z-10 rounded-sm bg-primary text-xs font-medium text-primary-foreground outline-none focus-visible:not-sr-only focus-visible:sticky focus-visible:top-16 focus-visible:flex focus-visible:h-6 focus-visible:items-center focus-visible:justify-center focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => onCreate(date, KEYBOARD_START)}
      >
        Add entry <span className="sr-only">on {day}</span>
      </button>
      {items.map((item) =>
        item.kind === "entry" ? (
          <EntryBlock key={item.entry.id} block={item} ppm={ppm} width={width / item.columns} now={now} timeZone={timeZone} onOpen={onOpen} />
        ) : (
          <StackBlock key={`${item.kind}:${item.parts[0]!.entry.id}`} stack={item} ppm={ppm} width={width / item.columns} now={now} timeZone={timeZone} onOpen={onOpen} />
        ),
      )}
      {nowMinute !== null && <NowLine top={nowMinute * ppm} />}
    </div>
  );
}
