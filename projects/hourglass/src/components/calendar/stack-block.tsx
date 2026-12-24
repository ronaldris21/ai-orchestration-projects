"use client";

import Link from "next/link";
import { useState } from "react";
import { timeRange } from "@/components/tracker/entry-labels";
import { ProjectDot } from "@/components/tracker/project-dot";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { DayPart, DayStack } from "@/lib/calendar/layout";
import { entryDurationSeconds, formatDuration } from "@/lib/time";
import { cn } from "@/lib/utils";
import { BOX, boxStyle } from "./box";
import type { CalendarEntry } from "./types";

const ROW = "flex w-full items-center gap-2 rounded-sm px-2 py-1 text-left text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring";

type RowProps = { part: DayPart<CalendarEntry>; now: Date; timeZone: string; onOpen: (entry: CalendarEntry) => void };

function StackRow({ part, now, timeZone, onOpen }: RowProps) {
  const { entry, running } = part;
  const seconds = entry.durationSeconds ?? entryDurationSeconds(entry, now);
  const end = entry.endedAt ?? new Date(entry.startedAt.getTime() + seconds * 1000);
  const content = (
    <>
      {entry.project ? <ProjectDot color={entry.project.color} /> : <span aria-hidden className="size-2 shrink-0 rounded-full border border-input" />}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">{entry.description || "(no description)"}</span>
        <span className="block truncate text-xs text-muted-foreground tabular-nums">
          {running ? "Running · " : ""}
          {timeRange(entry.startedAt, end, timeZone).text}
        </span>
      </span>
      <span className="shrink-0 font-semibold tabular-nums">{formatDuration(seconds, "full")}</span>
    </>
  );
  if (running) {
    return (
      <Link href="/tracker" className={ROW}>
        {content}
      </Link>
    );
  }
  return (
    <button type="button" className={ROW} onClick={() => onOpen(entry)}>
      {content}
    </button>
  );
}

type Props = { stack: DayStack<CalendarEntry>; ppm: number; width: number; now: Date; timeZone: string; onOpen: (entry: CalendarEntry) => void };

/** Entries that share one box, either too close to tell apart or beyond the lanes a column holds: it opens a list of them. */
export function StackBlock({ stack, ppm, width, now, timeZone, onOpen }: Props) {
  const [open, setOpen] = useState(false);
  const count = stack.parts.length;
  const short = stack.kind === "short";
  const style = boxStyle(stack, ppm);
  const covered = stack.covered * ppm;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        data-testid="calendar-stack"
        data-kind={stack.kind}
        className={cn(BOX, "border border-dashed border-input bg-muted text-foreground", width < 80 ? "px-1" : "px-2")}
        style={{ ...style, paddingBlock: 0 }}
      >
        {covered > 0 && <span aria-hidden className="shrink-0" style={{ height: covered }} />}
        <span className="flex h-6 shrink-0 items-center font-semibold whitespace-nowrap tabular-nums">
          {short ? (width < 80 ? `${count}×` : `${count} entries`) : `+${count}`}
        </span>
        <span className="sr-only">{short ? " close together" : " more at the same time"}, show the list</span>
      </PopoverTrigger>
      <PopoverContent className="w-72 overflow-y-auto p-1" aria-label={`${count} entries`}>
        <ul>
          {stack.parts.map((part) => (
            <li key={part.entry.id}>
              <StackRow
                part={part}
                now={now}
                timeZone={timeZone}
                onOpen={(entry) => {
                  setOpen(false);
                  onOpen(entry);
                }}
              />
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
