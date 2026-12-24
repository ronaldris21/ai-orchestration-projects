"use client";

import { useState } from "react";
import { ProjectDot } from "@/components/tracker/project-dot";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { Chip } from "@/lib/calendar/arrange";
import { MIN_BLOCK_PX } from "@/lib/calendar/zoom";
import { useFormat } from "@/lib/format/provider";
import { rangeText, secondsOf } from "./labels";
import type { CalendarEntry } from "./types";

type Props = { chip: Chip<CalendarEntry>; scale: number; now: Date; onOpen: (entry: CalendarEntry) => void };

const ROW =
  "flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring";

function Row({ entry, now, onPick }: { entry: CalendarEntry; now: Date; onPick: () => void }) {
  const fmt = useFormat();
  return (
    <button type="button" className={ROW} onClick={onPick}>
      {entry.project ? <ProjectDot color={entry.project.color} /> : <span aria-hidden className="size-2 shrink-0 rounded-full border border-input" />}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{entry.description || "(no description)"}</span>
        <span className="truncate text-xs text-muted-foreground">{[entry.project?.name, rangeText(entry, now, fmt)].filter(Boolean).join(" · ")}</span>
      </span>
      <span className="shrink-0 tabular-nums">{fmt.duration(secondsOf(entry, now))}</span>
    </button>
  );
}

/** Stands for entries that have no room of their own: "+2" beyond the lanes, or a run of very short ones. Opens a list. */
export function EntryChip({ chip, scale, now, onOpen }: Props) {
  const [open, setOpen] = useState(false);
  const fmt = useFormat();
  const { blocks, column, columns } = chip;
  const text = chip.kind === "more" ? `+${blocks.length}` : `${blocks.length} entries`;
  const times = blocks.map((b) => rangeText(b.entry, now, fmt));
  const label = chip.kind === "more" ? `${text} more entries: ${times.join(", ")}` : `${text}, short: ${times.join(", ")}`;
  const style = {
    top: chip.startMinute * scale,
    height: Math.max((chip.endMinute - chip.startMinute) * scale, MIN_BLOCK_PX),
    left: `${(column / columns) * 100}%`,
    width: `calc(${100 / columns}% - 4px)`,
  };
  return (
    <div className="absolute z-[1]" style={style}>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger
          data-testid="calendar-more"
          data-ux="entry-cluster"
          aria-label={label}
          title={label}
          className="flex size-full items-start justify-center overflow-hidden rounded-md border border-input bg-secondary px-1 py-1 text-xs leading-4 font-semibold text-secondary-foreground tabular-nums outline-none transition-colors duration-(--duration-fast) hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="truncate">{text}</span>
        </PopoverTrigger>
        <PopoverContent aria-label={label} className="w-80 max-w-[calc(100vw-1rem)] gap-1 overflow-y-auto p-1">
          {blocks.map((b) => (
            <Row
              key={b.entry.id}
              entry={b.entry}
              now={now}
              onPick={() => {
                setOpen(false);
                onOpen(b.entry);
              }}
            />
          ))}
        </PopoverContent>
      </Popover>
    </div>
  );
}
