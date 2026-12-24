import type { DayBlock } from "@/lib/calendar/layout";
import type { Formatter } from "@/lib/format";
import { useFormat } from "@/lib/format/provider";
import { DEFAULT_PROJECT_COLOR, PROJECT_COLOR_INK, toPaletteColor } from "@/lib/project-colors";
import { entryDurationSeconds } from "@/lib/time";
import { cn } from "@/lib/utils";
import { BOX, boxStyle } from "./box";
import { runningRange } from "./calendar-edits";
import type { CalendarEntry } from "./types";

/** The text color that reads on a project's color (measured for the palette in project-colors.ts). */
const inkOn = (color: string) => PROJECT_COLOR_INK[toPaletteColor(color) ?? DEFAULT_PROJECT_COLOR];

const LINE_PX = 16;
const PADDING_PX = 8;
/** Under this width a block says one thing per line and keeps words whole. */
const NARROW_PX = 80;
const WIDE_PX = 200;

type Text = { title: string; project: string | null; duration: string; times: string };
type Room = { lines: number; width: number };
type Shows = { project: boolean; duration: boolean; times: boolean };

/** How many lines of text fit under whatever covers the block's top. */
const linesFor = (height: number) => Math.max(1, Math.floor((height - PADDING_PX) / LINE_PX));

/** What the room holds: description, then project, then duration, then times, dropping from the end. */
function shows(text: Text, { lines, width }: Room): Shows {
  const narrow = width < NARROW_PX;
  const wide = width >= WIDE_PX;
  return { project: lines >= 3 && !narrow && !!text.project, duration: lines >= 2 || wide, times: lines >= 2 && wide };
}

/** A narrow lane drops the seconds of "1:30:00" so the hours and minutes stay whole. */
const narrowDuration = (duration: string) => duration.replace(/^(\d+:\d\d):\d\d$/, "$1");

function Title({ text, wrap }: { text: string; wrap: number }) {
  const label = text || <span className="italic">(no description)</span>;
  if (wrap === 1) return <span className="shrink-0 truncate font-semibold">{label} </span>;
  return (
    <span className="shrink-0 font-semibold" style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", WebkitLineClamp: wrap, overflow: "hidden" }}>
      {label}{" "}
    </span>
  );
}

/**
 * The visible lines. Each piece ends in a space: the text a voice command or axe reads off the block is its pieces run
 * together, and without one "1:30:00" and "9:00 AM" become a word the block's name doesn't hold.
 */
function Lines({ text, room }: { text: Text; room: Room }) {
  const { lines, width } = room;
  const shown = shows(text, room);
  const narrow = width < NARROW_PX;
  if (lines === 1 && width >= WIDE_PX) {
    return (
      <span className="flex min-w-0 gap-2">
        <span className="truncate font-semibold">{text.title || <span className="italic">(no description)</span>} </span>
        <span className="shrink-0 tabular-nums">{text.duration}</span>
      </span>
    );
  }
  const wrap = narrow ? 1 : Math.max(1, lines - Number(shown.project) - Number(shown.duration));
  return (
    <>
      <Title text={text.title} wrap={wrap} />
      {shown.project && <span className="truncate">{text.project} </span>}
      {shown.duration && (
        <span className="flex min-w-0 gap-2 tabular-nums">
          <span className="truncate">{narrow ? narrowDuration(text.duration) : text.duration} </span>
          {shown.times && <span className="truncate">{text.times}</span>}
        </span>
      )}
    </>
  );
}

/** What a short or narrow block leaves out, in the order its name lists it. */
function hiddenParts(text: Text, room: Room): string[] {
  const shown = shows(text, room);
  return [shown.project ? null : text.project, shown.duration ? null : text.duration, shown.times ? null : text.times].filter((part): part is string => !!part);
}

/** The block's name: the text it shows, in that order (so a voice command matches), then what it leaves out. */
function blockName(text: Text, room: Room, running: boolean): string {
  const shown = shows(text, room);
  const visible = [text.title || "No description", shown.project ? text.project : null, shown.duration ? text.duration : null, shown.times ? text.times : null];
  const name = [...visible.filter(Boolean), ...hiddenParts(text, room)].join(", ");
  return running ? `Running timer: ${name}. Edit` : name;
}

function blockText(block: DayBlock<CalendarEntry>, now: Date, fmt: Formatter): Text {
  const { entry, showsDuration } = block;
  const seconds = entry.durationSeconds ?? entryDurationSeconds(entry, now);
  const end = entry.endedAt ?? new Date(entry.startedAt.getTime() + seconds * 1000);
  return {
    title: entry.description,
    project: entry.project?.name ?? null,
    duration: showsDuration ? fmt.duration(seconds) : "Continued",
    times: entry.endedAt ? fmt.timeRange(entry.startedAt, end).text : runningRange(entry.startedAt, end, fmt),
  };
}

function blockClass({ entry, continuesFromPrevious, continuesToNext }: DayBlock<CalendarEntry>, width: number): string {
  return cn(
    BOX,
    "relative size-full",
    width < NARROW_PX ? "px-1" : "px-2",
    "ring-1 ring-card",
    !entry.project && "border border-input bg-muted text-foreground",
    continuesFromPrevious && "rounded-t-none border-t-2 border-dashed border-t-current",
    continuesToNext && "rounded-b-none border-b-2 border-dashed border-b-current",
  );
}

type Props = { block: DayBlock<CalendarEntry>; ppm: number; width: number; now: Date; onOpen: (entry: CalendarEntry) => void };

/** An entry's part of one day: a button at its minutes, colored by its project. The running timer opens the same editor. */
export function EntryBlock({ block, ppm, width, now, onOpen }: Props) {
  const { entry, running } = block;
  const fmt = useFormat();
  const style = boxStyle(block, ppm);
  const covered = block.covered * ppm;
  const text = blockText(block, now, fmt);
  const room = { lines: linesFor(style.height - covered), width };
  const hidden = hiddenParts(text, room).join(", ");
  const name = blockName(text, room, running);
  const details = [text.title || "No description", text.project, text.duration, text.times].filter(Boolean).join(", ");
  return (
    // The wrapper holds the place in the column and stacks above the now line, which would cross a running block's title.
    <div className="absolute" style={style}>
      <button
        type="button"
        data-testid="calendar-block"
        data-ux="entry-block"
        data-entry-id={entry.id}
        data-running={running ? "true" : undefined}
        aria-label={name}
        title={running ? `Running timer. Edit or stop it. ${details}` : details}
        className={blockClass(block, width)}
        style={entry.project ? { backgroundColor: entry.project.color, color: inkOn(entry.project.color) } : undefined}
        onClick={() => onOpen(entry)}
      >
        {covered > 0 && <span aria-hidden className="shrink-0" style={{ height: covered }} />}
        <Lines text={text} room={room} />
        {hidden && <span className="sr-only">, {hidden}</span>}
        {running && <span data-testid="calendar-running-edge" aria-hidden className="absolute inset-x-1 bottom-0.5 h-1 rounded-full bg-current" />}
      </button>
    </div>
  );
}
