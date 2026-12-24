import type { CSSProperties } from "react";
import type { Drawn } from "@/lib/calendar/arrange";
import { MIN_BLOCK_PX } from "@/lib/calendar/zoom";
import { useFormat } from "@/lib/format/provider";
import { cn } from "@/lib/utils";
import { describeBlock, inkOn, secondsOf } from "./labels";
import type { CalendarEntry } from "./types";

type Props = {
  block: Drawn<CalendarEntry>;
  /** Pixels per minute at the current zoom. */
  scale: number;
  /** The drawn width of one lane of this block, to decide how much it can say. */
  laneWidth: number;
  now: Date;
  onOpen: (entry: CalendarEntry) => void;
};

const BASE =
  "relative flex size-full flex-col items-stretch justify-start overflow-clip rounded-md text-left text-xs leading-4 shadow-xs ring-1 ring-card outline-none transition-[filter,box-shadow] duration-(--duration-fast) hover:brightness-110 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background motion-safe:animate-in motion-safe:fade-in-0";

const LINE_PX = 16;
const PAD_PX = 4;
/** Below this width a second line would only be ellipses. */
const NARROW_PX = 72;

/** Lines that fit: description, then project, then duration. A shorter block drops the project, then the duration. */
function linesFor(height: number, width: number): number {
  if (width < NARROW_PX) return 1;
  if (height >= 56) return 3;
  return height >= 40 ? 2 : 1;
}

/** One line cut with an ellipsis, or in a tall block several, never breaking inside a word. */
function Description({ text, lines }: { text: string; lines: number }) {
  const label = text || <span className="italic">(no description)</span>;
  if (lines === 1) return <span className="truncate font-semibold">{label}</span>;
  return (
    <span className="line-clamp-(--lines) shrink-0 overflow-hidden font-semibold text-ellipsis hyphens-auto" style={{ "--lines": lines } as CSSProperties}>
      {label}
    </span>
  );
}

/** The second line: the duration always shows whole, and the project gives way to it. */
function Detail({ project, duration }: { project: string | undefined; duration: string }) {
  if (!project) return <span className="truncate tabular-nums">{duration}</span>;
  return (
    <span className="flex gap-1 tabular-nums">
      <span className="truncate">{project}</span> <span className="shrink-0">· {duration}</span>
    </span>
  );
}

/**
 * The block's words. The spaces between the lines keep them apart in the text the accessible name is checked against
 * (WCAG 2.5.3). They stick under the day header, so a tall block scrolled past its start still says what it is.
 */
function BlockText({ block, height, width, now }: { block: Drawn<CalendarEntry>; height: number; width: number; now: Date }) {
  const { entry, showsDuration } = block;
  const fmt = useFormat();
  const lines = linesFor(height, width);
  const project = entry.project?.name;
  const duration = showsDuration ? fmt.duration(secondsOf(entry, now)) : "Continued";
  const room = Math.max(1, Math.floor((height - 2 * PAD_PX) / LINE_PX));
  // A narrow lane has no room for details, but a tall one can wrap the description instead of cutting it.
  const narrow = width < NARROW_PX;
  const titleLines = narrow ? room : lines === 3 ? Math.max(1, room - (project ? 2 : 1)) : 1;
  return (
    <span className="sticky top-(--stick) flex min-w-0 flex-col">
      <Description text={entry.description} lines={titleLines} />{" "}
      {lines === 3 && project && <span className="truncate">{project}</span>}{" "}
      {lines > 1 && <Detail project={lines === 2 ? project : undefined} duration={duration} />}
    </span>
  );
}

/** A running entry says so without motion: an open, dashed bottom edge inside the fill. */
function RunningMark() {
  return <span data-testid="calendar-running-edge" aria-hidden className="absolute inset-x-1 bottom-0.5 border-b-4 border-dashed border-current" />;
}

function blockClass({ entry, continuesFromPrevious, continuesToNext, running }: Drawn<CalendarEntry>, width: number): string {
  return cn(
    BASE,
    width < NARROW_PX ? "px-1" : "px-2",
    "py-1",
    !entry.project && "border border-input bg-muted text-foreground",
    running && "ring-2 ring-ring",
    continuesFromPrevious && "rounded-t-none",
    continuesToNext && "rounded-b-none",
  );
}

/**
 * An entry's part of one day: placed by its minutes and never taller than them, except for the 24px every target needs.
 * What a shorter block above covers of it is left blank, so its own words stay readable. The running timer opens the same
 * editor as the rest, with Stop.
 */
export function EntryBlock({ block, scale, laneWidth, now, onOpen }: Props) {
  const { entry, running, column, columns } = block;
  const fmt = useFormat();
  const height = Math.max((block.endMinute - block.startMinute) * scale, MIN_BLOCK_PX);
  const covered = block.coveredMinutes * scale;
  const label = describeBlock(entry, { showsDuration: block.showsDuration, now, fmt });
  const ink = entry.project ? inkOn(entry.project.color) : undefined;
  // A block drawn taller than its minutes would have the now line across its title.
  const raised = (block.endMinute - block.startMinute) * scale < MIN_BLOCK_PX;
  const style = { top: block.startMinute * scale, height, left: `${(column / columns) * 100}%`, width: `calc(${100 / columns}% - 4px)` };
  return (
    <div className={cn("absolute", raised && "z-[1]")} style={style}>
      <button
        type="button"
        data-testid="calendar-block"
        data-ux="entry-block"
        data-entry-id={entry.id}
        data-running={running ? "true" : undefined}
        aria-label={running ? `Running timer: ${label}. Edit` : label}
        title={running ? "Running timer. Edit or stop it." : label}
        onClick={() => onOpen(entry)}
        className={blockClass(block, laneWidth)}
        style={{ ...(entry.project && { backgroundColor: entry.project.color, color: ink }), ...(covered > 0 && { paddingTop: covered + PAD_PX }) }}
      >
        <BlockText block={block} height={height - covered} width={laneWidth} now={now} />
        {running && <RunningMark />}
      </button>
    </div>
  );
}
