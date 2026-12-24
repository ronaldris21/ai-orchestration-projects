"use client";

import Link from "next/link";
import { useState } from "react";
import { ProjectDot } from "@/components/tracker/project-dot";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { entryText } from "./entry-text";
import type { CalendarEntry } from "./types";

type Props = {
  /** `more`: lanes that don't fit the column. `fold`: entries too close together to label one by one. */
  kind: "fold" | "more";
  entries: CalendarEntry[];
  now: Date;
  timeZone: string;
  onOpen: (entry: CalendarEntry) => void;
};

const ROW =
  "flex min-h-11 w-full items-center gap-2 rounded-md px-2 py-1 text-left outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

function Row({ entry, now, timeZone, onOpen }: Pick<Props, "now" | "timeZone" | "onOpen"> & { entry: CalendarEntry }) {
  const text = entryText(entry, now, timeZone);
  const body = (
    <>
      <ProjectDot color={entry.project?.color ?? "var(--muted-foreground)"} />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{text.name}</span>
        <span className="truncate text-xs text-muted-foreground">{text.times}</span>
      </span>
      <span className="shrink-0 font-semibold tabular-nums">{text.duration}</span>
    </>
  );
  if (entry.endedAt === null) {
    return (
      <Link href="/tracker" className={ROW}>
        {body}
      </Link>
    );
  }
  return (
    <button type="button" className={ROW} onClick={() => onOpen(entry)}>
      {body}
    </button>
  );
}

/** A chip that stands for several entries and lists them. */
export function EntryGroup({ kind, entries, now, timeZone, onOpen }: Props) {
  const [open, setOpen] = useState(false);
  const count = entries.length;
  const names = entries.map((e) => e.description || "no description").join(", ");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        data-testid="calendar-group"
        className="@container flex size-full items-start justify-center overflow-hidden rounded-sm border border-input bg-secondary px-1 py-0.5 text-xs leading-4 font-semibold text-secondary-foreground ring-1 ring-card outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span className="truncate tabular-nums">{kind === "more" ? `+${count}` : `${count} entries`}</span>
        <span className="sr-only">
          {kind === "more" ? " more overlapping entries: " : " close together: "}
          {names}
        </span>
      </PopoverTrigger>
      <PopoverContent aria-label={`${count} entries`} className="w-72 p-1">
        <ul className="overflow-y-auto">
          {entries.map((entry) => (
            <li key={entry.id}>
              <Row
                entry={entry}
                now={now}
                timeZone={timeZone}
                onOpen={(e) => {
                  setOpen(false);
                  onOpen(e);
                }}
              />
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
