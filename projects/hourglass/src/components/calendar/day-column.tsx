import { useState } from "react";
import { MIN_BLOCK_PX, type Placed } from "@/lib/calendar/layout";
import { clockLabel, pxPerMinute, type Slot } from "@/lib/calendar/zoom";
import { useFormat } from "@/lib/format/provider";
import { entryDurationSeconds } from "@/lib/time";
import { civilLabel } from "@/lib/time/months";
import { cn } from "@/lib/utils";
import type { Draft } from "./create-entry-dialog";
import { LONG_DAY } from "./day-header";
import { EntryBlock } from "./entry-block";
import { EntryStack } from "./entry-stack";
import type { CalendarEntry } from "./types";

type Props = {
  index: number;
  date: string;
  items: Placed<CalendarEntry>[];
  slot: Slot;
  now: Date;
  /** The current minute, in today's column only. */
  nowMinute: number | null;
  /** Measured width, or null before the first measure. */
  columnWidth: number | null;
  onOpen: (entry: CalendarEntry) => void;
  onCreate: (draft: Draft) => void;
};

/** Clicks snap to the line above them: the slot, or half an hour when slots are coarser. */
const snapFor = (slot: Slot) => Math.min(slot, 30);

/** The start a pointer over empty grid stands for, or null when it is over a block. */
function useSlotPointer(slot: Slot) {
  const [hover, setHover] = useState<number | null>(null);
  const minuteAt = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return null;
    const minute = (e.clientY - e.currentTarget.getBoundingClientRect().top) / pxPerMinute(slot);
    return Math.max(0, Math.min(1440 - snapFor(slot), Math.floor(minute / snapFor(slot)) * snapFor(slot)));
  };
  return { hover, setHover, minuteAt };
}

/** Across today's column, over every block, edged in the card color so it reads on a project's color too. */
function NowLine({ top }: { top: number }) {
  return (
    <div data-testid="calendar-now-line" aria-hidden className="pointer-events-none absolute inset-x-0 z-20 h-0.5 bg-destructive ring-1 ring-card" style={{ top: top - 1 }}>
      <span className="absolute -top-1 left-0 size-2.5 rounded-full bg-destructive" />
    </div>
  );
}

/** One day: its blocks and stacks, the now line, and empty time that a click turns into a new entry. */
export function DayColumn({ index, date, items, slot, now, nowMinute, columnWidth, onOpen, onCreate }: Props) {
  const fmt = useFormat();
  const ppm = pxPerMinute(slot);
  const { hover, setHover, minuteAt } = useSlotPointer(slot);
  return (
    <div
      data-testid="calendar-day-column"
      data-date={date}
      role="group"
      aria-label={civilLabel(date, LONG_DAY)}
      className={cn("invisible relative isolate row-start-3 min-w-0 cursor-pointer border-r last:border-r-0 group-data-ready/grid:visible", nowMinute !== null && "bg-accent/30")}
      style={{ gridColumn: index + 2, height: 1440 * ppm }}
      onClick={(e) => {
        const minute = minuteAt(e);
        if (minute !== null) onCreate({ date, minute });
      }}
      onPointerMove={(e) => setHover(e.pointerType === "mouse" ? minuteAt(e) : null)}
      onPointerLeave={() => setHover(null)}
    >
      {hover !== null && (
        <div aria-hidden className="pointer-events-none absolute inset-x-1 flex items-center rounded-md border border-dashed border-primary px-1 text-xs text-primary tabular-nums" style={{ top: hover * ppm, height: MIN_BLOCK_PX }}>
          + {clockLabel(hover, fmt)}
        </div>
      )}
      {items.map((item) =>
        item.kind === "entry" ? (
          <EntryBlock
            key={`${item.block.entry.id}:${date}`}
            item={item}
            ppm={ppm}
            seconds={entryDurationSeconds(item.block.entry, now)}
            columnWidth={columnWidth}
            onOpen={onOpen}
          />
        ) : (
          <EntryStack key={`stack:${item.blocks[0]!.entry.id}`} item={item} ppm={ppm} now={now} onOpen={onOpen} />
        ),
      )}
      {nowMinute !== null && <NowLine top={nowMinute * ppm} />}
    </div>
  );
}
