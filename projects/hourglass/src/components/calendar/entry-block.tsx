import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import type { DayBlock } from "@/lib/calendar/layout";
import type { Formatter } from "@/lib/format";
import { useFormat } from "@/lib/format/provider";
import { DEFAULT_PROJECT_COLOR, PROJECT_COLOR_INK, toPaletteColor } from "@/lib/project-colors";
import { cn } from "@/lib/utils";
import { runningRange } from "./calendar-edits";
import type { CalendarEntry } from "./types";

/** The height of one grid row, whatever the zoom: a row stands for one slot. */
export const SLOT_PX = 60;
/** The smallest a block is drawn: one line of text and a target (WCAG 2.5.8). */
export const MIN_BLOCK_PX = 24;
/** The height of the sticky day headers; a tall block's text stays below them (`top-14`). */
export const HEADER_PX = 56;

/** The text color that reads on a project's color (measured for the palette in project-colors.ts). */
const inkOn = (color: string) => PROJECT_COLOR_INK[toPaletteColor(color) ?? DEFAULT_PROJECT_COLOR];

const projectStyle = (entry: CalendarEntry): React.CSSProperties | undefined =>
  entry.project ? { backgroundColor: entry.project.color, color: inkOn(entry.project.color) } : undefined;

/** "9:00 AM – 10:00 AM", or "9:00 AM – now" for the running timer. */
export function rangeText(entry: CalendarEntry, seconds: number, fmt: Formatter): string {
  const end = entry.endedAt ?? new Date(entry.startedAt.getTime() + seconds * 1000);
  return entry.endedAt ? fmt.timeRange(entry.startedAt, end).text : runningRange(entry.startedAt, end, fmt);
}

/** The block's accessible name: what is on it (in the order it is shown, "Continued" included), then when. */
function describe(entry: CalendarEntry, seconds: number, fmt: Formatter, continued: boolean): string {
  const parts = [entry.description || "No description", entry.project?.name, continued && "Continued", fmt.duration(seconds), rangeText(entry, seconds, fmt)];
  return parts.filter(Boolean).join(", ");
}

export const BLOCK_BASE =
  "relative flex size-full flex-col items-stretch justify-start overflow-clip rounded-md px-1.5 text-left text-xs leading-4 shadow-xs ring-1 ring-card outline-none transition-shadow duration-(--duration-fast) hover:shadow-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background";

function blockClass({ entry, continuesFromPrevious, continuesToNext }: DayBlock<CalendarEntry>): string {
  return cn(BLOCK_BASE, !entry.project && "border border-input bg-muted text-foreground", continuesFromPrevious && "rounded-t-none", continuesToNext && "rounded-b-none");
}

/** How many lines of text fit: description, then project, then duration. Less room drops the project, then the duration (kept for screen readers). */
const linesFor = (height: number) => (height >= 56 ? 3 : height >= 40 ? 2 : 1);

const LINE_PX = 16;
const BLOCK_PADDING_PX = 4;

/** Lines the description may take in a tall block: what is left after the project line (if any) and the duration line. */
const descriptionLines = (height: number, hasProject: boolean) => Math.max(1, Math.floor((height - BLOCK_PADDING_PX) / LINE_PX) - (hasProject ? 2 : 1));

/** One line, cut with an ellipsis, in a short block; in a tall one it wraps at word breaks and is cut after `wrapLines`. */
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
  const fmt = useFormat();
  const duration = showsDuration ? fmt.duration(seconds) : "Continued";
  const projectName = entry.project?.name;
  return (
    <>
      {/* Stays under the day headers while a tall block scrolls past. */}
      <span className={cn("sticky top-14 flex min-w-0 flex-col", height >= MIN_BLOCK_PX + 4 ? "py-0.5" : "py-1")}>
        {/* The spaces take no room in the column; without them the text reads as one word, unlike the block's name. */}
        <Description text={entry.description} wrapLines={lines === 3 ? descriptionLines(height, !!projectName) : 1} />{" "}
        {lines === 3 && projectName && <span className="truncate">{projectName}</span>}{" "}
        {/* A bullet, not a middle dot: the name check reads "·" as a word the block's name lacks. */}
        <span className={cn("truncate tabular-nums", lines === 1 && "sr-only")}>{lines === 2 ? [projectName, duration].filter(Boolean).join(" • ") : duration}</span>
      </span>
      {running && <span data-testid="calendar-running-edge" aria-hidden className="absolute inset-x-1 bottom-0.5 h-1 rounded-full bg-current" />}
    </>
  );
}

type Props = {
  block: DayBlock<CalendarEntry>;
  seconds: number;
  /** Height of the box, and how much of its top is under the block above, in px. */
  height: number;
  covered: number;
  onOpen: (entry: CalendarEntry) => void;
};

/** An entry's part of one day: a button colored by its project, with its details on hover and focus. */
export function EntryBlock({ block, seconds, height, covered, onOpen }: Props) {
  const { entry, running } = block;
  const fmt = useFormat();
  const range = rangeText(entry, seconds, fmt);
  const label = describe(entry, seconds, fmt, !block.showsDuration);
  const common = {
    "data-testid": "calendar-block",
    "data-ux": "entry-block",
    "data-entry-id": entry.id,
    className: blockClass(block),
    style: { ...projectStyle(entry), paddingTop: covered },
  };
  const trigger = (
    <button
      type="button"
      data-running={running ? "true" : undefined}
      aria-label={running ? `Running timer: ${label}. Edit` : label}
      onClick={() => onOpen(entry)}
      {...common}
    />
  );
  return (
    <Tooltip>
      <TooltipTrigger render={trigger}>
        <BlockText block={block} seconds={seconds} height={height - covered} />
      </TooltipTrigger>
      <TooltipContent side="right" className="flex-col items-start gap-0.5">
        <span className="font-semibold">{entry.description || "No description"}</span>
        {entry.project && <span>{[entry.project.name, entry.project.clientName].filter(Boolean).join(" · ")}</span>}
        <span className="tabular-nums">
          {range} · {fmt.duration(seconds)}
        </span>
        {running && <span>Running. Edit or stop it.</span>}
      </TooltipContent>
    </Tooltip>
  );
}
