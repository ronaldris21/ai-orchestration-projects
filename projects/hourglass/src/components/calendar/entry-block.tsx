import Link from "next/link";
import type { DayBlock } from "@/lib/calendar/layout";
import { MIN_BLOCK_MINUTES } from "@/lib/calendar/layout";
import { DEFAULT_PROJECT_COLOR, PROJECT_COLOR_INK, toPaletteColor } from "@/lib/project-colors";
import { formatDuration } from "@/lib/time";
import { cn } from "@/lib/utils";
import { timeRange } from "@/components/tracker/entry-labels";
import type { CalendarEntry } from "./types";

/** One pixel per minute: a block's top and height are its minutes. */
export const MINUTE_PX = 1;

type Props = { block: DayBlock<CalendarEntry>; seconds: number; timeZone: string; onOpen: (entry: CalendarEntry) => void };

/** The text color that reads on a project's color (measured for the palette in project-colors.ts). */
const inkOn = (color: string) => PROJECT_COLOR_INK[toPaletteColor(color) ?? DEFAULT_PROJECT_COLOR];

function describe(entry: CalendarEntry, seconds: number, timeZone: string): string {
  const end = entry.endedAt ?? new Date(entry.startedAt.getTime() + seconds * 1000);
  const parts = [entry.description || "No description", entry.project?.name, formatDuration(seconds, "full"), timeRange(entry.startedAt, end, timeZone).text];
  return parts.filter(Boolean).join(", ");
}

/** An entry's part of one day: a button positioned by its minutes, colored by its project, wide enough for its column group. */
export function EntryBlock({ block, seconds, timeZone, onOpen }: Props) {
  const { entry, running, continuesFromPrevious, continuesToNext, showsDuration } = block;
  const height = Math.max(block.endMinute - block.startMinute, MIN_BLOCK_MINUTES) * MINUTE_PX;
  const color = entry.project?.color;
  const label = describe(entry, seconds, timeZone);
  const className = cn(
    "relative flex size-full flex-col items-stretch justify-start overflow-hidden rounded-md px-1.5 py-0.5 text-left text-xs leading-4 shadow-xs ring-1 ring-card outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background",
    color ? undefined : "border border-input bg-muted text-foreground",
    continuesFromPrevious && "rounded-t-none",
    continuesToNext && "rounded-b-none",
  );
  const style = color ? { backgroundColor: color, color: inkOn(color) } : undefined;
  const lines = height >= 56 ? 3 : height >= 40 ? 2 : 1;
  const duration = showsDuration ? formatDuration(seconds, "full") : "Continued";
  const content = (
    <>
      <span className="block truncate font-semibold">{entry.description || <span className="italic">(no description)</span>}</span>
      {lines >= 3 && entry.project && <span className="block truncate">{entry.project.name}</span>}
      {lines >= 2 ? (
        <span className="block truncate tabular-nums">
          {lines === 2 && entry.project ? `${entry.project.name} · ` : ""}
          {duration}
        </span>
      ) : (
        <span className="sr-only">{duration}</span>
      )}
      {running && (
        <span data-testid="calendar-running-edge" aria-hidden className="absolute inset-x-0 bottom-0 h-1 bg-current motion-safe:animate-pulse" />
      )}
    </>
  );

  return (
    <div
      className="absolute px-px"
      style={{ top: block.startMinute * MINUTE_PX, height, left: `${(block.column / block.columns) * 100}%`, width: `${100 / block.columns}%` }}
    >
      {running ? (
        <Link href="/tracker" data-testid="calendar-block" data-running="true" data-entry-id={entry.id} aria-label={`Running timer: ${label}. Open the tracker`} title="Running. Stop it in the tracker." className={className} style={style}>
          {content}
        </Link>
      ) : (
        <button type="button" data-testid="calendar-block" data-entry-id={entry.id} aria-label={label} title={label} onClick={() => onOpen(entry)} className={className} style={style}>
          {content}
        </button>
      )}
    </div>
  );
}
