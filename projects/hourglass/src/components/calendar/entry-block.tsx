import { timeRange } from "@/components/tracker/entry-labels";
import { MIN_BLOCK_MINUTES, type DayBlock } from "@/lib/calendar/layout";
import { DEFAULT_PROJECT_COLOR, PROJECT_COLOR_INK, toPaletteColor } from "@/lib/project-colors";
import { formatDuration } from "@/lib/time";
import { cn } from "@/lib/utils";
import { runningRange } from "./calendar-edits";
import type { CalendarEntry } from "./types";

/** One pixel per minute: a block's top and height are its minutes. */
export const MINUTE_PX = 1;

type Props = { block: DayBlock<CalendarEntry>; seconds: number; timeZone: string; onOpen: (entry: CalendarEntry) => void };

/** The text color that reads on a project's color (measured for the palette in project-colors.ts). */
const inkOn = (color: string) => PROJECT_COLOR_INK[toPaletteColor(color) ?? DEFAULT_PROJECT_COLOR];

function describe(entry: CalendarEntry, seconds: number, timeZone: string): string {
  const end = entry.endedAt ?? new Date(entry.startedAt.getTime() + seconds * 1000);
  const range = entry.endedAt ? timeRange(entry.startedAt, end, timeZone).text : runningRange(entry.startedAt, end, timeZone);
  const parts = [entry.description || "No description", entry.project?.name, formatDuration(seconds, "full"), range];
  return parts.filter(Boolean).join(", ");
}

const BASE =
  "relative flex size-full flex-col items-stretch justify-start overflow-hidden rounded-md px-1.5 py-0.5 text-left text-xs leading-4 shadow-xs ring-1 ring-card outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background";

function blockClass({ entry, continuesFromPrevious, continuesToNext }: DayBlock<CalendarEntry>): string {
  return cn(BASE, !entry.project && "border border-input bg-muted text-foreground", continuesFromPrevious && "rounded-t-none", continuesToNext && "rounded-b-none");
}

/** How many lines of text fit: description, then project, then duration. Less room drops the project, then the duration (kept for screen readers). */
const linesFor = (height: number) => (height >= 56 ? 3 : height >= 40 ? 2 : 1);

const LINE_PX = 16;
const BLOCK_PADDING_PX = 4;

/** Lines the description may take in a tall block: what is left after the project line (if any) and the duration line. */
const descriptionLines = (height: number, hasProject: boolean) => Math.max(1, Math.floor((height - BLOCK_PADDING_PX) / LINE_PX) - (hasProject ? 2 : 1));

/** One line, cut with an ellipsis, in a short block; in a tall one it wraps and is cut after `wrapLines`. */
function Description({ text, wrapLines }: { text: string; wrapLines: number }) {
  const label = text || <span className="italic">(no description)</span>;
  if (wrapLines === 1) return <span className="truncate font-semibold">{label}</span>;
  return (
    <span className="font-semibold break-words" style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: wrapLines, overflow: "hidden" }}>
      {label}
    </span>
  );
}

function BlockText({ block, seconds, height }: { block: DayBlock<CalendarEntry>; seconds: number; height: number }) {
  const { entry, running, showsDuration } = block;
  const lines = linesFor(height);
  const duration = showsDuration ? formatDuration(seconds, "full") : "Continued";
  const projectName = entry.project?.name;
  return (
    <>
      <Description text={entry.description} wrapLines={lines === 3 ? descriptionLines(height, !!projectName) : 1} />
      {lines === 3 && projectName && <span className="truncate">{projectName}</span>}
      <span className={cn("truncate tabular-nums", lines === 1 && "sr-only")}>
        {lines === 2 && projectName ? `${projectName} · ` : ""}
        {duration}
      </span>
      {running && <span data-testid="calendar-running-edge" aria-hidden className="absolute inset-x-1 bottom-0.5 h-1 rounded-full bg-current motion-safe:animate-pulse" />}
    </>
  );
}

/** An entry's part of one day: a button positioned by its minutes, colored by its project, wide enough for its column group. */
export function EntryBlock({ block, seconds, timeZone, onOpen }: Props) {
  const { entry, running } = block;
  const height = Math.max(block.endMinute - block.startMinute, MIN_BLOCK_MINUTES) * MINUTE_PX;
  const label = describe(entry, seconds, timeZone);
  const common = {
    "data-testid": "calendar-block",
    "data-entry-id": entry.id,
    className: blockClass(block),
    style: entry.project ? { backgroundColor: entry.project.color, color: inkOn(entry.project.color) } : undefined,
    children: <BlockText block={block} seconds={seconds} height={height} />,
  };
  // A block drawn taller than its time would have the now line (z-10) across its title.
  const overNowLine = running && block.endMinute - block.startMinute < MIN_BLOCK_MINUTES && "z-20";
  return (
    <div className={cn("absolute px-px", overNowLine)} style={{ top: block.startMinute * MINUTE_PX, height, left: `${(block.column / block.columns) * 100}%`, width: `${100 / block.columns}%` }}>
      <button
        type="button"
        data-running={running ? "true" : undefined}
        aria-label={running ? `Running timer: ${label}. Edit` : label}
        title={running ? "Running timer. Edit or stop it." : label}
        onClick={() => onOpen(entry)}
        {...common}
      />
    </div>
  );
}
