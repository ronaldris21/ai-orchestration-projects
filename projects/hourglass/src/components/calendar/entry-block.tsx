import Link from "next/link";
import { timeRange } from "@/components/tracker/entry-labels";
import { MIN_BLOCK_PX, type DayBlock, type Placed } from "@/lib/calendar/layout";
import { DEFAULT_PROJECT_COLOR, PROJECT_COLOR_INK, toPaletteColor } from "@/lib/project-colors";
import { formatDuration } from "@/lib/time";
import { cn } from "@/lib/utils";
import { boxStyle } from "./box";
import type { CalendarEntry } from "./types";

type Props = { item: Placed<CalendarEntry> & { kind: "entry" }; ppm: number; seconds: number; timeZone: string; columnWidth: number | null; onOpen: (entry: CalendarEntry) => void };

/** A lane under this many pixels keeps the title and the duration, and drops the project. */
const NARROW_LANE_PX = 72;
/** From this width a running timer's title and elapsed time share a line without cutting the title to nothing. */
const BESIDE_LANE_PX = 140;

/** The text color that reads on a project's color (measured for the palette in project-colors.ts). */
const inkOn = (color: string) => PROJECT_COLOR_INK[toPaletteColor(color) ?? DEFAULT_PROJECT_COLOR];

/**
 * Starts with the words on the block, in order, so the name matches what a sighted user reads. `durationFirst` is for a
 * block that writes the duration before the project: a running one, and one in a narrow lane.
 */
function describe({ entry, showsDuration }: DayBlock<CalendarEntry>, seconds: number, timeZone: string, durationFirst: boolean): string {
  const end = entry.endedAt ?? new Date(entry.startedAt.getTime() + seconds * 1000);
  const project = entry.project?.name;
  const duration = [!showsDuration && "Continued", formatDuration(seconds, "full")];
  const middle = durationFirst ? [...duration, project] : [project, ...duration];
  return [entry.description || "No description", ...middle, timeRange(entry.startedAt, end, timeZone).text].filter(Boolean).join(", ");
}

const BASE =
  "absolute flex flex-col items-stretch justify-start scroll-mt-14 scroll-ml-16 overflow-hidden rounded-md px-1 py-1 text-left text-xs leading-4 shadow-xs ring-1 ring-card outline-none transition-shadow duration-(--duration-fast) hover:shadow-md focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background";

function blockClass({ entry, continuesFromPrevious, continuesToNext }: DayBlock<CalendarEntry>): string {
  return cn(BASE, !entry.project && "border border-input bg-muted text-foreground", continuesFromPrevious && "rounded-t-none", continuesToNext && "rounded-b-none");
}

/** How many lines of text fit: description, then project, then duration. Less room drops the project, then the duration (kept for screen readers). */
const linesFor = (height: number) => (height >= 56 ? 3 : height >= 40 ? 2 : 1);

const LINE_PX = 16;
const BLOCK_PADDING_PX = 4;

/** Lines the description may take in a tall block: what is left after `others` lines. */
const titleLines = (height: number, others: number) => Math.max(1, Math.floor((height - BLOCK_PADDING_PX) / LINE_PX) - others);

const RunningDot = () => <span aria-hidden className="mr-1 inline-block size-2 rounded-full bg-current" />;

const titleOf = (text: string) => text || <span className="italic">(no description)</span>;

/** One line, cut with an ellipsis, or wrapped over `wrapLines` and cut after the last. */
function Description({ text, wrapLines, running, breakAnywhere }: { text: string; wrapLines: number; running: boolean; breakAnywhere?: boolean }) {
  const label = (
    <>
      {running && <RunningDot />}
      {titleOf(text)}
    </>
  );
  if (wrapLines === 1) return <span className="shrink-0 truncate font-semibold">{label}</span>;
  return (
    <span className={cn("shrink-0 font-semibold break-words", breakAnywhere && "hyphens-auto [overflow-wrap:anywhere]")} style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: wrapLines, overflow: "hidden" }}>
      {label}
    </span>
  );
}

type TextProps = { block: DayBlock<CalendarEntry>; duration: string; height: number };

/** A narrow lane: the title wraps over the block's height, then the whole duration, set tight so it is never cut. */
function NarrowText({ block, duration, height }: TextProps) {
  return (
    <>
      <Description text={block.entry.description} wrapLines={titleLines(height, 1)} running={false} breakAnywhere />{" "}
      <span className={cn("shrink-0 tracking-tighter tabular-nums", linesFor(height) === 1 && "sr-only")}>{duration}</span>
    </>
  );
}

/**
 * A running timer shows its elapsed time: beside the title where both fit, else on the line under it. A block too short
 * for two lines in a slim lane keeps the title and leaves the time to screen readers and the now line.
 */
function RunningText({ block, duration, height, beside }: TextProps & { beside: boolean }) {
  const { description, project } = block.entry;
  const elapsed = <span className={cn("shrink-0 tracking-tighter tabular-nums", !beside && height < 2 * LINE_PX && "sr-only")}>{duration}</span>;
  return (
    <>
      <span className={cn("flex shrink-0", beside ? "gap-1" : "flex-col")}>
        <span className="min-w-0 truncate font-semibold">
          <RunningDot />
          {titleOf(description)}
        </span>{" "}
        {elapsed}
      </span>{" "}
      {linesFor(height) === 3 && project && <span className="shrink-0 truncate">{project.name}</span>}
    </>
  );
}

function FullText({ block, duration, height, shared }: TextProps & { shared: boolean }) {
  const lines = linesFor(height);
  const project = block.entry.project?.name;
  const wrapLines = lines === 3 && !shared ? titleLines(height, project ? 2 : 1) : 1;
  return (
    <>
      <Description text={block.entry.description} wrapLines={wrapLines} running={false} />{" "}
      {lines === 3 && project && <span className="shrink-0 truncate">{project}</span>}{" "}
      <span className={cn("shrink-0 truncate tabular-nums", lines === 1 && "sr-only")}>
        {lines === 2 && project ? `${project} · ` : ""}
        {duration}
      </span>
    </>
  );
}

type BlockTextProps = { block: DayBlock<CalendarEntry>; seconds: number; height: number; shared: boolean; laneWidth: number };

/** The spaces between the spans keep the words apart in the text a screen reader or axe reads off the block. */
function BlockText({ block, seconds, height, shared, laneWidth }: BlockTextProps) {
  const text = { block, height, duration: block.showsDuration ? formatDuration(seconds, "full") : "Continued" };
  if (block.running) {
    return (
      <>
        <RunningText {...text} beside={laneWidth >= BESIDE_LANE_PX} />
        <span data-testid="calendar-running-edge" aria-hidden className="absolute inset-x-0 bottom-0 h-1 bg-current opacity-60" />
      </>
    );
  }
  return laneWidth < NARROW_LANE_PX ? <NarrowText {...text} /> : <FullText {...text} shared={shared} />;
}

/** The lane's width, or a wide one before the column is measured. */
const laneWidthOf = ({ columns, reservedPx }: Props["item"], columnWidth: number | null) => (columnWidth === null ? BESIDE_LANE_PX : (columnWidth - reservedPx) / columns);

/** An entry's part of one day: a button at its own minutes, colored by its project. A running one links to the tracker. */
export function EntryBlock({ item, ppm, seconds, timeZone, columnWidth, onOpen }: Props) {
  const { block } = item;
  const { entry, running } = block;
  const style = boxStyle(item, ppm);
  // Room a short entry above covers, rounded up to the 4px grid.
  const inset = Math.ceil((item.insetMinutes * ppm) / 4) * 4;
  const laneWidth = laneWidthOf(item, columnWidth);
  const label = describe(block, seconds, timeZone, running || laneWidth < NARROW_LANE_PX);
  // A timer that just started is drawn taller than its time, so the now line would cross its title: it goes over the line.
  const overLine = running && (block.endMinute - block.startMinute) * ppm < MIN_BLOCK_PX && { zIndex: 11 };
  const common = {
    "data-testid": "calendar-block",
    "data-ux": "entry-block",
    "data-entry-id": entry.id,
    className: blockClass(block),
    style: { ...style, ...overLine, ...(inset > 0 && { paddingTop: inset + BLOCK_PADDING_PX }), ...(entry.project && { backgroundColor: entry.project.color, color: inkOn(entry.project.color) }) },
    children: <BlockText block={block} seconds={seconds} height={style.height - inset} shared={item.columns > 1} laneWidth={laneWidth} />,
  };
  return running ? (
    <Link href="/tracker" data-running="true" aria-label={`Running timer: ${label}. Open the tracker`} title="Running. Stop it in the tracker." {...common} />
  ) : (
    <button type="button" aria-label={label} title={label} onClick={() => onOpen(entry)} {...common} />
  );
}
