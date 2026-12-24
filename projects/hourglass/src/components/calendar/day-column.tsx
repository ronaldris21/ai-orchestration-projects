"use client";

import { useState } from "react";
import { useFormat } from "@/lib/format/provider";
import { arrangeDay, MIN_LANE_PX } from "@/lib/calendar/arrange";
import type { DayBlock } from "@/lib/calendar/layout";
import { MIN_BLOCK_PX, type Slot } from "@/lib/calendar/zoom";
import { cn } from "@/lib/utils";
import { EntryBlock } from "./entry-block";
import { EntryChip } from "./entry-chip";
import { clockLabel, noon, WEEKDAY_LONG } from "./labels";
import type { CalendarEntry, Draft } from "./types";

type Props = {
  date: string;
  column: number;
  blocks: DayBlock<CalendarEntry>[];
  slot: Slot;
  scale: number;
  width: number;
  today: boolean;
  last: boolean;
  nowMinute: number | null;
  now: Date;
  onOpen: (entry: CalendarEntry) => void;
  onAdd: (draft: Draft) => void;
};

/** The slot under a pointer, as a draft: it starts on a slot boundary and is one slot long. */
export function slotAt(date: string, minute: number, slot: Slot): Draft {
  const start = Math.max(0, Math.min(1440 - slot, Math.floor(minute / slot) * slot));
  return { date, startMinute: start, endMinute: start + slot };
}

function NowLine({ minute, scale }: { minute: number; scale: number }) {
  return (
    <div data-testid="calendar-now-line" aria-hidden className="pointer-events-none absolute inset-x-0 h-0.5 bg-destructive" style={{ top: minute * scale }}>
      <span className="absolute -top-[3px] -left-1 size-2 rounded-full bg-destructive" />
    </div>
  );
}

/** Shows where a click would add an entry. Mouse only: a finger has no hover. */
function Ghost({ draft, scale }: { draft: Draft; scale: number }) {
  const fmt = useFormat();
  return (
    <div
      aria-hidden
      data-testid="calendar-ghost"
      className="pointer-events-none absolute inset-x-1 overflow-hidden rounded-md border border-dashed border-input bg-accent/40 px-1 text-xs leading-4 text-accent-foreground tabular-nums"
      style={{ top: draft.startMinute * scale, height: Math.max((draft.endMinute - draft.startMinute) * scale, MIN_BLOCK_PX) }}
    >
      + {clockLabel(draft.startMinute, fmt)}
    </div>
  );
}

function minuteUnder(e: React.MouseEvent<HTMLDivElement>, scale: number): number {
  return (e.clientY - e.currentTarget.getBoundingClientRect().top) / scale;
}

/** One day: its blocks placed by their minutes, and every empty stretch a place to click to add time. */
export function DayColumn({ date, column, blocks, slot, scale, width, today, last, nowMinute, now, onOpen, onAdd }: Props) {
  const [hover, setHover] = useState<Draft | null>(null);
  const arranged = arrangeDay(blocks, { maxLanes: Math.floor(width / MIN_LANE_PX), minMinutes: MIN_BLOCK_PX / scale });
  const move = (e: React.PointerEvent<HTMLDivElement>) => {
    const next = e.pointerType === "mouse" && e.target === e.currentTarget ? slotAt(date, minuteUnder(e, scale), slot) : null;
    if (next?.startMinute !== hover?.startMinute) setHover(next);
  };
  return (
    <div
      data-testid="calendar-day-column"
      data-date={date}
      role="group"
      aria-label={WEEKDAY_LONG.format(noon(date))}
      className={cn("relative isolate cursor-pointer", !last && "border-r", today && "bg-accent/40")}
      style={{ height: 1440 * scale, gridColumn: column, gridRow: 2 }}
      // Keyboard users add with the + in the day's header.
      onClick={(e) => e.target === e.currentTarget && onAdd(slotAt(date, minuteUnder(e, scale), slot))}
      onPointerMove={move}
      onPointerLeave={() => setHover(null)}
    >
      {hover && <Ghost draft={hover} scale={scale} />}
      {/* Under the blocks: a running block drawn taller than its minutes is not struck through. */}
      {nowMinute !== null && <NowLine minute={nowMinute} scale={scale} />}
      {arranged.blocks.map((block) => (
        <EntryBlock key={block.entry.id} block={block} scale={scale} laneWidth={width / block.columns} now={now} onOpen={onOpen} />
      ))}
      {arranged.chips.map((chip) => (
        <EntryChip key={`${chip.kind}:${chip.blocks[0]!.entry.id}`} chip={chip} scale={scale} now={now} onOpen={onOpen} />
      ))}
    </div>
  );
}
