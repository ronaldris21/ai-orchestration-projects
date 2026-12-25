import { MIN_BLOCK_PX, type DayBlock, type Placed } from "@/lib/calendar/layout";
import type { Formatter } from "@/lib/format";
import { useFormat } from "@/lib/format/provider";
import { DEFAULT_PROJECT_COLOR, PROJECT_COLOR_INK, toPaletteColor } from "@/lib/project-colors";
import { cn } from "@/lib/utils";
import { boxStyle, insetPx } from "./box";
import { runningRange } from "./calendar-edits";
import type { CalendarEntry } from "./types";

type Props = { item: Placed<CalendarEntry> & { kind: "entry" }; ppm: number; seconds: number; columnWidth: number | null; onOpen: (entry: CalendarEntry) => void };

/** A lane under this many pixels keeps the title and the duration, and drops the project. */
const NARROW_LANE_PX = 72;
/** Under this width a duration would be cut: the block shows its title only, and its accessible name says the rest. */
const TITLE_ONLY_LANE_PX = 48;
/** Under this width a title stays on one line with an ellipsis: wrapping there would leave a word or less per line. */
const WRAP_LANE_PX = 64;
/** From this width a running timer's title and elapsed time share a line without cutting the title to nothing. */
const BESIDE_LANE_PX = 140;

/** The text color that reads on a project's color (measured for the palette in project-colors.ts). */
const inkOn = (color: string) => PROJECT_COLOR_INK[toPaletteColor(color) ?? DEFAULT_PROJECT_COLOR];

/**
 * Starts with the words on the block, in order, so the name matches what a sighted user reads. `durationFirst` is for a
 * block that writes the duration before the project: a running one, and one in a narrow lane.
 */
function describe({ entry, showsDuration }: DayBlock<CalendarEntry>, seconds: number, fmt: Formatter, durationFirst: boolean): string {
  const end = entry.endedAt ?? new Date(entry.startedAt.getTime() + seconds * 1000);
  const range = entry.endedAt ? fmt.timeRange(entry.startedAt, end).text : runningRange(entry.startedAt, end, fmt);
  const project = entry.project?.name;
  const duration = [!showsDuration && "Continued", fmt.duration(seconds)];
  const middle = durationFirst ? [...duration, project] : [project, ...duration];
  return [entry.description || "No description", ...middle, range].filter(Boolean).join(", ");
}

const BASE =
  "absolute flex flex-col items-stretch justify-start scroll-mt-20 scroll-ml-16 overflow-hidden rounded-md px-1 py-1 text-left text-xs leading-4 shadow-xs ring-1 ring-card outline-none transition-shadow duration-(--duration-fast) hover:shadow-md focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background";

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

/** All a lane under TITLE_ONLY_LANE_PX has room for: one line, cut with an ellipsis. */
const TitleOnly = ({ text }: { text: string }) => <span className="shrink-0 truncate font-semibold">{titleOf(text)}</span>;

/** One line, cut with an ellipsis, or wrapped between words over `wrapLines` and cut after the last. */
function Description({ text, wrapLines, running }: { text: string; wrapLines: number; running: boolean }) {
  const label = (
    <>
      {running && <RunningDot />}
      {titleOf(text)}
    </>
  );
  if (wrapLines === 1) return <span className="shrink-0 truncate font-semibold">{label}</span>;
  return (
    <span className="shrink-0 font-semibold" style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: wrapLines, overflow: "hidden" }}>
      {label}
    </span>
  );
}

type TextProps = { block: DayBlock<CalendarEntry>; duration: string; height: number };

/** A narrow lane: the title, then the whole duration, set tight so it is never cut. No word is ever split. */
function NarrowText({ block, duration, height, wraps }: TextProps & { wraps: boolean }) {
  return (
    <>
      <Description text={block.entry.description} wrapLines={wraps ? titleLines(height, 1) : 1} running={false} />{" "}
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
  const elapsed = <span className={cn("shrink-0 tracking-tighter tabular-nums", !beside && linesFor(height) === 1 && "sr-only")}>{duration}</span>;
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

function FullText({ block, duration, height }: TextProps) {
  const lines = linesFor(height);
  const project = block.entry.project?.name;
  const wrapLines = lines === 3 ? titleLines(height, project ? 2 : 1) : 1;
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

type BlockTextProps = { block: DayBlock<CalendarEntry>; seconds: number; height: number; laneWidth: number };

/** The spaces between the spans keep the words apart in the text a screen reader or axe reads off the block. */
function BlockText({ block, seconds, height, laneWidth }: BlockTextProps) {
  const fmt = useFormat();
  const text = { block, height, duration: block.showsDuration ? fmt.duration(seconds) : "Continued" };
  const titleOnly = laneWidth < TITLE_ONLY_LANE_PX;
  if (block.running) {
    return (
      <>
        {titleOnly ? <TitleOnly text={block.entry.description} /> : <RunningText {...text} beside={laneWidth >= BESIDE_LANE_PX} />}
        <span data-testid="calendar-running-edge" aria-hidden className="absolute inset-x-1 bottom-0.5 h-1 rounded-full bg-current opacity-60" />
      </>
    );
  }
  if (titleOnly) return <TitleOnly text={block.entry.description} />;
  return laneWidth < NARROW_LANE_PX ? <NarrowText {...text} wraps={laneWidth >= WRAP_LANE_PX} /> : <FullText {...text} />;
}

/** The lane's width, or a wide one before the column is measured. */
const laneWidthOf = ({ columns, reservedPx }: Props["item"], columnWidth: number | null) => (columnWidth === null ? BESIDE_LANE_PX : (columnWidth - reservedPx) / columns);

/** A running block's accessible name and tooltip say that the timer is still on. */
const nameOf = (label: string, running: boolean) =>
  running ? { "data-running": "true", "aria-label": `Running timer: ${label}. Edit`, title: "Running timer. Edit or stop it." } : { "aria-label": label, title: label };

function fillOf({ project }: CalendarEntry, inset: number): React.CSSProperties {
  return { ...(inset > 0 && { paddingTop: inset + BLOCK_PADDING_PX }), ...(project && { backgroundColor: project.color, color: inkOn(project.color) }) };
}

/** An entry's part of one day: a button at its own minutes, colored by its project. It opens the editor. */
export function EntryBlock({ item, ppm, seconds, columnWidth, onOpen }: Props) {
  const { block } = item;
  const { entry, running } = block;
  const style = boxStyle(item, ppm);
  const inset = insetPx(item, ppm);
  const laneWidth = laneWidthOf(item, columnWidth);
  const label = describe(block, seconds, useFormat(), running || laneWidth < NARROW_LANE_PX);
  // A block drawn taller than its time would have the now line (z-20) across its title.
  const overNowLine = running && (item.endMinute - item.startMinute) * ppm < MIN_BLOCK_PX;
  const button = (
    <button
      type="button"
      data-testid="calendar-block"
      data-entry-id={entry.id}
      {...nameOf(label, running)}
      onClick={() => onOpen(entry)}
      className={cn(blockClass(block), laneWidth < TITLE_ONLY_LANE_PX && "px-0.5", running && "relative size-full")}
      style={{ ...(!running && style), ...fillOf(entry, inset) }}
    >
      <BlockText block={block} seconds={seconds} height={style.height - inset} laneWidth={laneWidth} />
    </button>
  );
  if (!running) return button;
  return (
    <div className="absolute" style={{ ...style, zIndex: overNowLine ? 30 : style.zIndex }}>
      {button}
    </div>
  );
}
