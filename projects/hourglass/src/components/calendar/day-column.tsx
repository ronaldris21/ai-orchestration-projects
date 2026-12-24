"use client";

import { ArrowDown, ArrowUp } from "lucide-react";
import { useMemo, useState } from "react";
import { arrangeColumn, MIN_BLOCK_PX, type ColumnItem } from "@/lib/calendar/layout";
import { PX_PER_MINUTE, type Slot } from "@/lib/calendar/zoom";
import { useFormat } from "@/lib/format/provider";
import { formatClock } from "@/lib/time";
import { cn } from "@/lib/utils";
import { EntryBlock } from "./entry-block";
import { EntryGroup } from "./entry-group";
import type { CalendarDay, CalendarEntry, NewSlot } from "./types";

const LONG_DAY = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
export const longDay = (date: string) => LONG_DAY.format(new Date(`${date}T12:00:00Z`));

const LAST_MINUTE = 24 * 60 - 1;

type Props = {
  day: CalendarDay;
  slot: Slot;
  maxLanes: number;
  /** The minutes on screen, to count what is out of sight. */
  visible: { from: number; to: number };
  today: boolean;
  /** The current minute, on today only. */
  nowMinute: number | null;
  now: Date;
  onOpen: (entry: CalendarEntry) => void;
  onCreate: (slot: NewSlot) => void;
  onReveal: (minute: number) => void;
};

/** One day: its blocks placed by their minutes, and an empty area that starts a new entry at the slot clicked. */
export function DayColumn({ day, slot, maxLanes, visible, today, nowMinute, now, onOpen, onCreate, onReveal }: Props) {
  const ppm = PX_PER_MINUTE[slot];
  const fmt = useFormat();
  const [hover, setHover] = useState<number | null>(null);
  const items = useMemo(() => arrangeColumn(day.blocks, { maxLanes, pxPerMinute: ppm }), [day.blocks, maxLanes, ppm]);

  const slotAt = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return null;
    const minute = (e.clientY - e.currentTarget.getBoundingClientRect().top) / ppm;
    return Math.min(Math.floor(minute / slot) * slot, 24 * 60 - slot);
  };

  return (
    <div
      data-testid="calendar-day-column"
      data-date={day.date}
      role="group"
      aria-label={longDay(day.date)}
      onClick={(e) => {
        const start = slotAt(e);
        if (start !== null) onCreate({ date: day.date, start, end: Math.min(start + slot, LAST_MINUTE) });
      }}
      onPointerMove={(e) => e.pointerType === "mouse" && setHover(slotAt(e))}
      onPointerLeave={() => setHover(null)}
      className={cn("relative isolate flex cursor-cell flex-col justify-between border-r last:border-r-0", today && "bg-accent/30")}
      style={{ height: 24 * 60 * ppm }}
    >
      <OutOfSight side="above" items={items} ppm={ppm} visible={visible} date={day.date} onReveal={onReveal} />
      {hover !== null && (
        <span aria-hidden className="pointer-events-none absolute inset-x-0.5 flex items-start rounded-sm border border-dashed border-ring px-1 text-xs leading-4 text-muted-foreground tabular-nums" style={{ top: hover * ppm, height: Math.max(slot * ppm, MIN_BLOCK_PX) }}>
          + {fmt.wallClock(formatClock(hover))}
        </span>
      )}
      {items.map((item) => (
        <Placed key={keyOf(item)} item={item} ppm={ppm} now={now} onOpen={onOpen} />
      ))}
      {nowMinute !== null && <NowLine top={nowMinute * ppm} />}
      <OutOfSight side="below" items={items} ppm={ppm} visible={visible} date={day.date} onReveal={onReveal} />
    </div>
  );
}

const keyOf = (item: ColumnItem<CalendarEntry>) => (item.kind === "block" ? item.block.entry.id : `${item.kind}:${item.blocks[0]!.entry.id}`);

const heightOf = (item: ColumnItem<CalendarEntry>, ppm: number) => Math.max((item.endMinute - item.startMinute) * ppm, MIN_BLOCK_PX);

type PlacedProps = Pick<Props, "now" | "onOpen"> & { item: ColumnItem<CalendarEntry>; ppm: number };

function Placed({ item, ppm, now, onOpen }: PlacedProps) {
  const height = heightOf(item, ppm);
  const style = { top: item.startMinute * ppm, height, left: `${(item.column / item.columns) * 100}%`, width: `${100 / item.columns}%` };
  return (
    <div className={cn("absolute px-px", overNowLine(item, ppm) && "z-20")} style={style}>
      {item.kind === "block" ? (
        <EntryBlock block={item.block} height={height} now={now} onOpen={onOpen} />
      ) : (
        <EntryGroup kind={item.kind} entries={item.blocks.map((b) => b.entry)} now={now} onOpen={onOpen} />
      )}
    </div>
  );
}

/** A running block drawn taller than its time would have the now line (z-10) across its title. */
const overNowLine = (item: ColumnItem<CalendarEntry>, ppm: number) => item.kind === "block" && item.block.running && (item.endMinute - item.startMinute) * ppm < MIN_BLOCK_PX;

type OutProps = { side: "above" | "below"; items: ColumnItem<CalendarEntry>[]; ppm: number; visible: Props["visible"]; date: string; onReveal: Props["onReveal"] };

/** How many entries are scrolled out of this column on one side; a press scrolls to the nearest. Sticks to the grid's edge. */
function OutOfSight({ side, items, ppm, visible, date, onReveal }: OutProps) {
  const above = side === "above";
  const margin = 8 / ppm;
  const hidden = items.filter((i) => (above ? i.startMinute + heightOf(i, ppm) / ppm <= visible.from + margin : i.startMinute >= visible.to - margin));
  const count = hidden.reduce((n, i) => n + (i.kind === "block" ? 1 : i.blocks.length), 0);
  const nearest = above ? hidden[hidden.length - 1] : hidden[0];
  const word = above ? "earlier" : "later";
  const Icon = above ? ArrowUp : ArrowDown;
  return (
    <div className={cn("pointer-events-none sticky z-10 h-0", above ? "top-16" : "bottom-0")}>
      {nearest && (
        <button
          type="button"
          data-testid={`calendar-${word}`}
          onClick={() => onReveal(nearest.startMinute)}
          className={cn(
            "pointer-events-auto absolute left-1/2 flex h-6 -translate-x-1/2 items-center gap-1 rounded-full border border-input bg-popover px-2 text-xs font-medium whitespace-nowrap text-popover-foreground shadow-md outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
            above ? "top-1" : "bottom-1",
          )}
        >
          <Icon aria-hidden className="size-3" />
          <span className="tabular-nums">{count}</span>
          <span>{word}</span>
          <span className="sr-only">on {longDay(date)}</span>
        </button>
      )}
    </div>
  );
}

function NowLine({ top }: { top: number }) {
  return (
    <div data-testid="calendar-now-line" aria-hidden className="pointer-events-none absolute inset-x-0 z-10 h-0.5 bg-primary" style={{ top: top - 1 }}>
      <span className="absolute -top-[3px] -left-1 size-2 rounded-full bg-primary" />
    </div>
  );
}
