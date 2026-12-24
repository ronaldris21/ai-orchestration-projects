"use client";

import Link from "next/link";
import { useState } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import type { DayGroup, Part } from "@/lib/calendar/layout";
import { entryDurationSeconds, formatDuration } from "@/lib/time";
import { cn } from "@/lib/utils";
import { BLOCK_BASE, rangeText } from "./entry-block";
import type { CalendarEntry } from "./types";

type Props = { group: DayGroup<CalendarEntry>; now: Date; timeZone: string; height: number; covered: number; onOpen: (entry: CalendarEntry) => void };

const ROW = "flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-accent hover:text-accent-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

/** Entries drawn as one: short ones that would hide each other ("3 entries"), or lanes too narrow to read ("+2"). It opens their list. */
export function EntryGroup({ group, now, timeZone, height, covered, onOpen }: Props) {
  const [open, setOpen] = useState(false);
  const count = group.parts.length;
  const seconds = (p: Part<CalendarEntry>) => p.entry.durationSeconds ?? entryDurationSeconds(p.entry, now);
  const short = group.reason === "short";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        data-testid="calendar-group"
        className={cn(BLOCK_BASE, "border border-input bg-secondary py-1 font-semibold text-secondary-foreground", !short && "items-center px-1")}
        style={{ paddingTop: covered || undefined }}
      >
        <span className="sticky top-14 truncate">
          {short ? `${count} entries` : `+${count}`}
          <span className="sr-only">
            {short ? "" : " more"}, {group.parts.map((p) => p.entry.description || "No description").join(", ")}. Show the list
          </span>
        </span>
        {short && height >= 40 && <span className="truncate font-normal tabular-nums">{formatDuration(group.parts.reduce((n, p) => n + seconds(p), 0), "full")}</span>}
      </PopoverTrigger>
      <PopoverContent aria-label={`${count} entries`} side="right" className="w-72 overflow-y-auto p-1">
        <ul className="flex flex-col">
          {group.parts.map((p) => {
            const body = (
              <>
                <span aria-hidden className={cn("mt-1 size-2 shrink-0 rounded-full", !p.entry.project && "border border-input")} style={{ backgroundColor: p.entry.project?.color }} />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate font-medium">{p.entry.description || "No description"}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {rangeText(p.entry, seconds(p), timeZone)} · {formatDuration(seconds(p), "full")}
                  </span>
                </span>
              </>
            );
            return (
              <li key={p.entry.id}>
                {p.running ? (
                  <Link href="/tracker" className={ROW}>
                    {body}
                  </Link>
                ) : (
                  <button
                    type="button"
                    className={ROW}
                    onClick={() => {
                      setOpen(false);
                      onOpen(p.entry);
                    }}
                  >
                    {body}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      </PopoverContent>
    </Popover>
  );
}

