import Link from "next/link";
import { timeRange } from "@/components/tracker/entry-labels";
import type { DayBlock } from "@/lib/calendar/layout";
import { DEFAULT_PROJECT_COLOR, PROJECT_COLOR_INK, toPaletteColor } from "@/lib/project-colors";
import { entryDurationSeconds, formatDuration } from "@/lib/time";
import { cn } from "@/lib/utils";
import { BOX, boxStyle } from "./box";
import type { CalendarEntry } from "./types";

/** The text color that reads on a project's color (measured for the palette in project-colors.ts). */
const inkOn = (color: string) => PROJECT_COLOR_INK[toPaletteColor(color) ?? DEFAULT_PROJECT_COLOR];

const LINE_PX = 16;
const PADDING_PX = 8;
/** Under this width a block says one thing per line and keeps words whole. */
const NARROW_PX = 80;
const WIDE_PX = 200;

type Text = { title: string; project: string | null; duration: string; short: string; times: string };
type Room = { lines: number; width: number };

/** How many lines of text fit under whatever covers the block's top. */
const linesFor = (height: number) => Math.max(1, Math.floor((height - PADDING_PX) / LINE_PX));

function Title({ text, wrap }: { text: string; wrap: number }) {
  const label = text || <span className="italic">(no description)</span>;
  if (wrap === 1) return <span className="shrink-0 truncate font-semibold">{label}</span>;
  return (
    <span className="shrink-0 font-semibold" style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: wrap, overflow: "hidden" }}>
      {label}
    </span>
  );
}

const durationLine = (text: Text, width: number) => {
  if (width < NARROW_PX) return text.short;
  return width >= WIDE_PX ? `${text.times} · ${text.duration}` : text.duration;
};

/** The visible lines: description, then project, then duration, dropping from the end as room runs out. */
function Lines({ text, room }: { text: Text; room: Room }) {
  const { lines, width } = room;
  const wide = width >= WIDE_PX;
  const narrow = width < NARROW_PX;
  const showProject = lines >= 3 && !narrow && !!text.project;
  const showDuration = lines >= 2;
  const wrap = narrow ? 1 : Math.max(1, lines - Number(showProject) - Number(showDuration));
  if (lines === 1 && wide) {
    return (
      <span className="flex min-w-0 gap-2">
        <span className="truncate font-semibold">{text.title || <span className="italic">(no description)</span>}</span>
        <span className="shrink-0 tabular-nums">{text.duration}</span>
      </span>
    );
  }
  return (
    <>
      <Title text={text.title} wrap={wrap} />
      {showProject && <span className="truncate">{text.project}</span>}
      {showDuration && <span className="truncate tabular-nums">{durationLine(text, width)}</span>}
    </>
  );
}

/** What a short or narrow block leaves out, still there for a screen reader. */
function hiddenText(text: Text, { lines, width }: Room): string {
  const narrow = width < NARROW_PX;
  const durationShown = (lines >= 2 && !narrow) || width >= WIDE_PX;
  const timesShown = lines >= 2 && width >= WIDE_PX;
  return [lines >= 3 && !narrow ? null : text.project, durationShown ? null : text.duration, timesShown ? null : text.times].filter(Boolean).join(", ");
}

function blockText(block: DayBlock<CalendarEntry>, now: Date, timeZone: string): Text {
  const { entry, showsDuration } = block;
  const seconds = entry.durationSeconds ?? entryDurationSeconds(entry, now);
  const end = entry.endedAt ?? new Date(entry.startedAt.getTime() + seconds * 1000);
  return {
    title: entry.description,
    project: entry.project?.name ?? null,
    duration: showsDuration ? formatDuration(seconds, "full") : "Continued",
    short: showsDuration ? formatDuration(seconds, "compact") : "cont.",
    times: timeRange(entry.startedAt, end, timeZone).text,
  };
}

function blockClass({ entry, continuesFromPrevious, continuesToNext }: DayBlock<CalendarEntry>, width: number): string {
  return cn(
    BOX,
    width < NARROW_PX ? "px-1" : "px-2",
    "ring-1 ring-card",
    !entry.project && "border border-input bg-muted text-foreground",
    continuesFromPrevious && "rounded-t-none border-t-2 border-dashed border-t-current",
    continuesToNext && "rounded-b-none border-b-2 border-dashed border-b-current",
  );
}

type Props = { block: DayBlock<CalendarEntry>; ppm: number; width: number; now: Date; timeZone: string; onOpen: (entry: CalendarEntry) => void };

/** An entry's part of one day: a box at its minutes, colored by its project. Its accessible name is its own text. */
export function EntryBlock({ block, ppm, width, now, timeZone, onOpen }: Props) {
  const { entry, running } = block;
  const style = boxStyle(block, ppm);
  const covered = block.covered * ppm;
  const text = blockText(block, now, timeZone);
  const room = { lines: linesFor(style.height - covered), width };
  const hidden = hiddenText(text, room);
  const common = {
    "data-testid": "calendar-block",
    "data-ux": "entry-block",
    "data-entry-id": entry.id,
    className: blockClass(block, width),
    style: entry.project ? { ...style, backgroundColor: entry.project.color, color: inkOn(entry.project.color) } : style,
    title: [text.title || "No description", text.project, text.duration, text.times].filter(Boolean).join(", "),
  };
  const children = (
    <>
      {covered > 0 && <span aria-hidden className="shrink-0" style={{ height: covered }} />}
      <Lines text={text} room={room} />
      {hidden && <span className="sr-only">, {hidden}</span>}
      {running && <span data-testid="calendar-running-edge" aria-hidden className="absolute inset-x-0 bottom-0 h-1 bg-current" />}
    </>
  );
  if (!running) {
    return (
      <button type="button" {...common} onClick={() => onOpen(entry)}>
        {children}
      </button>
    );
  }
  return (
    <Link href="/tracker" data-running="true" {...common} title={`${common.title}. Running: stop it in the tracker.`}>
      <span className="sr-only">Running timer: </span>
      {children}
    </Link>
  );
}
