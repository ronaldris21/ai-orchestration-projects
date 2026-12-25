import { useState } from "react";
import { ProjectDot } from "@/components/tracker/project-dot";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { DayBlock, Placed } from "@/lib/calendar/layout";
import type { Formatter } from "@/lib/format";
import { useFormat } from "@/lib/format/provider";
import { entryDurationSeconds } from "@/lib/time";
import { cn } from "@/lib/utils";
import { boxStyle, insetPx } from "./box";
import { runningRange } from "./calendar-edits";
import type { CalendarEntry } from "./types";

type Props = { item: Placed<CalendarEntry> & { kind: "stack" }; ppm: number; now: Date; onOpen: (entry: CalendarEntry) => void };

const ROW = "flex min-h-11 w-full shrink-0 items-center gap-2 rounded-md px-2 py-1 text-left text-sm outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring";

function StackRow({ block, now, onPick }: { block: DayBlock<CalendarEntry>; now: Date; onPick: (entry: CalendarEntry) => void }) {
  const { entry, running } = block;
  const fmt = useFormat();
  const seconds = entry.durationSeconds ?? entryDurationSeconds(entry, now);
  const end = entry.endedAt ?? new Date(entry.startedAt.getTime() + seconds * 1000);
  return (
    <button type="button" className={ROW} onClick={() => onPick(entry)}>
      {entry.project ? <ProjectDot color={entry.project.color} /> : <span aria-hidden className="size-2.5 shrink-0 rounded-full border border-input" />}
      <span className="min-w-0 flex-1">
        <span className="block font-medium wrap-anywhere">{entry.description || "(no description)"}</span>
        <span className="block text-xs wrap-anywhere text-muted-foreground tabular-nums">
          {running ? runningRange(entry.startedAt, end, fmt) : fmt.timeRange(entry.startedAt, end).text}
          {entry.project && ` · ${entry.project.name}`}
        </span>
      </span>
      <span className="shrink-0 font-semibold tabular-nums">{fmt.duration(seconds)}</span>
    </button>
  );
}

/** The number on a "+N" chip, which has 22 px for it: small from two digits on. */
export const chipText = (count: number) => ({ text: count > 99 ? "99+" : `+${count}`, small: count > 9 });

/** What the stack says: how many it holds beyond the lanes on screen, or how many short entries and their total. */
function stackText({ reason, blocks }: Props["item"], now: Date, fmt: Formatter): { short: string; full: string } {
  const count = blocks.length;
  if (reason === "lanes") return { short: chipText(count).text, full: `+${count} more ${count === 1 ? "entry" : "entries"}` };
  const seconds = blocks.reduce((n, b) => n + (b.entry.durationSeconds ?? entryDurationSeconds(b.entry, now)), 0);
  const full = `${count} short entries · ${fmt.duration(seconds)}`;
  return { short: full, full };
}

/** Entries there is no room to draw one by one: a chip over their time that opens a list of them. */
export function EntryStack({ item, ppm, now, onOpen }: Props) {
  const [open, setOpen] = useState(false);
  const inset = insetPx(item, ppm);
  const { short, full } = stackText(item, now, useFormat());
  const pick = (entry: CalendarEntry) => {
    setOpen(false);
    onOpen(entry);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        data-testid="calendar-stack"
        data-entry-group=""
        aria-label={`${full}. Show the list`}
        title={full}
        className={cn(
          "absolute flex items-start justify-center overflow-hidden rounded-md scroll-mt-20 scroll-ml-16 border border-primary bg-card px-1 py-0.5 text-xs leading-4 font-semibold text-primary shadow-xs outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring",
          // The chip is as narrow as a target may be: padding would cut its "+N".
          item.reason === "lanes" && "px-0",
          item.reason === "lanes" && chipText(item.blocks.length).small && "text-[10px] tracking-tighter",
        )}
        style={{ ...boxStyle(item, ppm), ...(inset > 0 && { paddingTop: inset + 2 }) }}
      >
        <span className="truncate">{short}</span>
      </PopoverTrigger>
      <PopoverContent data-entry-group-panel="" className="w-80 max-w-[calc(100vw-1rem)] overflow-y-auto p-1" aria-label={full}>
        {item.blocks.map((block) => (
          <StackRow key={block.entry.id} block={block} now={now} onPick={pick} />
        ))}
      </PopoverContent>
    </Popover>
  );
}
