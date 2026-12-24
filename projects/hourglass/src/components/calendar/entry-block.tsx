import Link from "next/link";
import type { DayBlock } from "@/lib/calendar/layout";
import { cn } from "@/lib/utils";
import { entryText, inkOn } from "./entry-text";
import type { CalendarEntry } from "./types";

type Props = { block: DayBlock<CalendarEntry>; height: number; now: Date; timeZone: string; onOpen: (entry: CalendarEntry) => void };

const BASE =
  "@container relative flex size-full flex-col items-stretch justify-start overflow-hidden rounded-sm px-1.5 py-0.5 text-left text-xs leading-4 ring-1 ring-card outline-none focus-visible:z-10 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background";

function blockClass({ entry, continuesFromPrevious, continuesToNext }: DayBlock<CalendarEntry>): string {
  return cn(BASE, !entry.project && "border border-input bg-muted text-foreground", continuesFromPrevious && "rounded-t-none", continuesToNext && "rounded-b-none");
}

/** How many rows the block has room for: name; name and one row of details; name, project and length. */
const rowsFor = (height: number) => (height >= 56 ? 3 : height >= 40 ? 2 : 1);

const LINE_PX = 16;
const BLOCK_PADDING_PX = 4;

type Text = { name: string; project: string | undefined; duration: string; times: string; running: boolean };

/** Visible from 14rem (a day column); read out everywhere. */
const Times = ({ text }: { text: string }) => <span className="sr-only shrink-0 tabular-nums @[14rem]:not-sr-only">{text}</span>;

const Length = ({ text }: { text: Text }) => (
  <span className="flex shrink-0 items-center gap-1 tabular-nums">
    {text.running && <span aria-hidden className="size-1.5 rounded-full bg-current" />}
    {text.duration}
  </span>
);

/** A short block is one row. The length shows when the column has room beside the name. */
function OneRow({ text }: { text: Text }) {
  return (
    <span className="flex min-w-0 gap-2">
      <span className="truncate font-semibold">{text.name}</span>
      <span className="sr-only">{text.project}</span>
      <span className="ml-auto flex shrink-0 gap-3">
        <span className="sr-only @[9rem]:not-sr-only">
          <Length text={text} />
        </span>
        <Times text={text.times} />
      </span>
    </span>
  );
}

function TwoRows({ text }: { text: Text }) {
  return (
    <>
      <span className="truncate font-semibold">{text.name}</span>
      <span className="flex min-w-0 justify-between gap-2">
        <span className="truncate @max-[4rem]:sr-only">{text.project}</span>
        <span className="ml-auto flex shrink-0 gap-3">
          <Length text={text} />
          <Times text={text.times} />
        </span>
      </span>
    </>
  );
}

/** A tall block gives the name every line the project and length leave; a narrow lane shows only the name, down the block. */
function ThreeRows({ text, height }: { text: Text; height: number }) {
  const all = Math.floor((height - BLOCK_PADDING_PX) / LINE_PX);
  const lines = Math.max(1, all - (text.project ? 2 : 1));
  return (
    <>
      <span className="line-clamp-(--all) font-semibold break-words hyphens-auto @max-[4rem]:-mx-0.5 @[4rem]:line-clamp-(--lines)" style={{ "--all": all, "--lines": lines } as React.CSSProperties}>
        {text.name}
      </span>
      {text.project && <span className="truncate @max-[4rem]:sr-only">{text.project}</span>}
      <span className="flex min-w-0 gap-3 @max-[4rem]:sr-only">
        <Length text={text} />
        <Times text={text.times} />
      </span>
    </>
  );
}

function BlockText({ block, height, now, timeZone }: Pick<Props, "block" | "height" | "now" | "timeZone">) {
  const { entry, running, showsDuration } = block;
  const all = entryText(entry, now, timeZone);
  const text: Text = { ...all, duration: showsDuration ? all.duration : "Continued", project: entry.project?.name, running };
  const rows = rowsFor(height);
  return (
    <>
      {rows === 1 && <OneRow text={text} />}
      {rows === 2 && <TwoRows text={text} />}
      {rows === 3 && <ThreeRows text={text} height={height} />}
      {running && (
        <>
          <span className="sr-only">Running timer. Open the tracker</span>
          <span data-testid="calendar-running-edge" aria-hidden className="absolute inset-x-0 bottom-0 h-1 bg-current" />
        </>
      )}
    </>
  );
}

/** An entry's part of one day, colored by its project. Its name comes from its own text, so what is read matches what is seen. */
export function EntryBlock({ block, height, now, timeZone, onOpen }: Props) {
  const { entry, running } = block;
  const text = entryText(entry, now, timeZone);
  const common = {
    "data-testid": "calendar-block",
    "data-ux": "entry-block",
    "data-entry-id": entry.id,
    className: blockClass(block),
    style: entry.project ? { backgroundColor: entry.project.color, color: inkOn(entry.project.color) } : undefined,
    title: [text.name, entry.project?.name, text.duration, text.times].filter(Boolean).join(", "),
    children: <BlockText block={block} height={height} now={now} timeZone={timeZone} />,
  };
  return running ? <Link href="/tracker" data-running="true" {...common} /> : <button type="button" onClick={() => onOpen(entry)} {...common} />;
}
