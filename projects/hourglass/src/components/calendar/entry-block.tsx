import Link from "next/link";
import { timeRange } from "@/components/tracker/entry-labels";
import type { DayBlock, Placed } from "@/lib/calendar/layout";
import { DEFAULT_PROJECT_COLOR, PROJECT_COLOR_INK, toPaletteColor } from "@/lib/project-colors";
import { formatDuration } from "@/lib/time";
import { cn } from "@/lib/utils";
import { boxStyle } from "./box";
import type { CalendarEntry } from "./types";

type Props = { item: Placed<CalendarEntry> & { kind: "entry" }; ppm: number; seconds: number; timeZone: string; onOpen: (entry: CalendarEntry) => void };

/** The text color that reads on a project's color (measured for the palette in project-colors.ts). */
const inkOn = (color: string) => PROJECT_COLOR_INK[toPaletteColor(color) ?? DEFAULT_PROJECT_COLOR];

/** Starts with the words on the block, in order, so the name matches what a sighted user reads. */
function describe({ entry, showsDuration }: DayBlock<CalendarEntry>, seconds: number, timeZone: string): string {
  const end = entry.endedAt ?? new Date(entry.startedAt.getTime() + seconds * 1000);
  const parts = [entry.description || "No description", entry.project?.name, !showsDuration && "Continued", formatDuration(seconds, "full"), timeRange(entry.startedAt, end, timeZone).text];
  return parts.filter(Boolean).join(", ");
}

const BASE =
  "@container absolute flex flex-col items-stretch justify-start overflow-hidden rounded-md px-1 py-1 text-left text-xs leading-4 shadow-xs ring-1 ring-card outline-none transition-shadow duration-(--duration-fast) hover:shadow-md focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background";

function blockClass({ entry, continuesFromPrevious, continuesToNext }: DayBlock<CalendarEntry>): string {
  return cn(BASE, !entry.project && "border border-input bg-muted text-foreground", continuesFromPrevious && "rounded-t-none", continuesToNext && "rounded-b-none");
}

/** How many lines of text fit: description, then project, then duration. Less room drops the project, then the duration (kept for screen readers). */
const linesFor = (height: number) => (height >= 56 ? 3 : height >= 40 ? 2 : 1);

const LINE_PX = 16;
const BLOCK_PADDING_PX = 4;

/** Lines the description may take in a tall block: what is left after the project line (if any) and the duration line. */
const descriptionLines = (height: number, hasProject: boolean) => Math.max(1, Math.floor((height - BLOCK_PADDING_PX) / LINE_PX) - (hasProject ? 2 : 1));

/** A block in a shared lane or without three lines keeps its description on one. */
const wrapLinesFor = (height: number, hasProject: boolean, shared: boolean) => (linesFor(height) === 3 && !shared ? descriptionLines(height, hasProject) : 1);

/** One line, cut with an ellipsis, in a short block or a shared lane; in a tall one it wraps and is cut after `wrapLines`. */
function Description({ text, wrapLines, running }: { text: string; wrapLines: number; running: boolean }) {
  const label = (
    <>
      {running && <span aria-hidden className="mr-1 inline-block size-2 rounded-full bg-current" />}
      {text || <span className="italic">(no description)</span>}
    </>
  );
  if (wrapLines === 1) return <span className="shrink-0 truncate font-semibold">{label}</span>;
  return (
    <span className="shrink-0 font-semibold break-words" style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: wrapLines, overflow: "hidden" }}>
      {label}
    </span>
  );
}

/** "2:00:00", without the seconds where a lane is too narrow for them: a cut "2:00:…" would read as something else. */
function Duration({ seconds }: { seconds: number }) {
  const full = formatDuration(seconds, "full");
  return (
    <>
      {full.slice(0, -3)}
      <span className="@max-[4.5rem]:hidden">{full.slice(-3)}</span>
    </>
  );
}

/** The spaces between the spans keep the words apart in the text a screen reader or axe reads off the block. */
function BlockText({ block, seconds, height, shared }: { block: DayBlock<CalendarEntry>; seconds: number; height: number; shared: boolean }) {
  const { entry, running, showsDuration } = block;
  const lines = linesFor(height);
  const duration = showsDuration ? <Duration seconds={seconds} /> : "Continued";
  const projectName = entry.project?.name;
  return (
    <>
      <Description text={entry.description} wrapLines={wrapLinesFor(height, !!projectName, shared)} running={running} />{" "}
      {lines === 3 && projectName && <span className="shrink-0 truncate">{projectName}</span>}{" "}
      <span className={cn("shrink-0 truncate tabular-nums", lines === 1 && "sr-only")}>
        {lines === 2 && projectName ? `${projectName} · ` : ""}
        {duration}
      </span>
      {running && <span data-testid="calendar-running-edge" aria-hidden className="absolute inset-x-0 bottom-0 h-1 bg-current opacity-60" />}
    </>
  );
}

/** An entry's part of one day: a button at its own minutes, colored by its project. A running one links to the tracker. */
export function EntryBlock({ item, ppm, seconds, timeZone, onOpen }: Props) {
  const { block } = item;
  const { entry, running } = block;
  const style = boxStyle(item, ppm);
  // Room a short entry above covers, rounded up to the 4px grid.
  const inset = Math.ceil((item.insetMinutes * ppm) / 4) * 4;
  const label = describe(block, seconds, timeZone);
  const common = {
    "data-testid": "calendar-block",
    "data-ux": "entry-block",
    "data-entry-id": entry.id,
    className: blockClass(block),
    style: { ...style, ...(inset > 0 && { paddingTop: inset + BLOCK_PADDING_PX }), ...(entry.project && { backgroundColor: entry.project.color, color: inkOn(entry.project.color) }) },
    children: <BlockText block={block} seconds={seconds} height={style.height - inset} shared={item.columns > 1} />,
  };
  return running ? (
    <Link href="/tracker" data-running="true" aria-label={`Running timer: ${label}. Open the tracker`} title="Running. Stop it in the tracker." {...common} />
  ) : (
    <button type="button" aria-label={label} title={label} onClick={() => onOpen(entry)} {...common} />
  );
}
