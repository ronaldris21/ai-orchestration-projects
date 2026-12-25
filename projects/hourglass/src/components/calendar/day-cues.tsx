import { ArrowDown, ArrowUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { clockLabel } from "@/lib/calendar/zoom";
import type { Formatter } from "@/lib/format";
import { useFormat } from "@/lib/format/provider";
import { civilLabel } from "@/lib/time/months";
import { cn } from "@/lib/utils";
import { LONG_DAY } from "./day-header";
import type { DaySpan } from "./use-grid-viewport";

/** One day column's entries past the edges of the grid, nearest first. Empty for a column that is not fully on screen. */
export type ColumnCues = { date: string; above: readonly DaySpan[]; below: readonly DaySpan[] };

type Edge = "earlier" | "later";

/** Under this column width the arrow is dropped and the text set tight, so it fits. */
const NARROW_CUE_PX = 128;

/** "Next 1 PM" or "Earlier 12 AM" for one entry, "3 more · 9:10 AM" for several. */
function cueText(hidden: readonly DaySpan[], edge: Edge, fmt: Formatter): string {
  const count = hidden.reduce((n, s) => n + s.count, 0);
  const time = clockLabel(Math.floor(hidden[0]!.minute), fmt);
  if (count > 1) return `${count} more · ${time}`;
  return `${edge === "earlier" ? "Earlier" : "Next"} ${time}`;
}

type CueProps = { date: string; hidden: readonly DaySpan[]; edge: Edge; columnWidth: number; onReveal: (span: DaySpan) => void };

function Cue({ date, hidden, edge, columnWidth, onReveal }: CueProps) {
  const fmt = useFormat();
  const nearest = hidden[0];
  if (!nearest) return null;
  const narrow = columnWidth < NARROW_CUE_PX;
  const text = cueText(hidden, edge, fmt);
  const label = `${text}, ${edge} on ${civilLabel(date, LONG_DAY)}`;
  const Arrow = edge === "earlier" ? ArrowUp : ArrowDown;
  return (
    <Button type="button" variant="ghost" size="xs" aria-label={label} title={label} onClick={() => onReveal(nearest)} className={cn("w-full rounded-none px-0 font-semibold text-primary tabular-nums", narrow && "tracking-tighter")}>
      {!narrow && <Arrow />}
      {text}
    </Button>
  );
}

type Props = { columns: readonly ColumnCues[]; columnWidth: number; onReveal: (span: DaySpan) => void };

/** The strip under the day headers. It is there only while something is above, and sits in the lead row on open. */
export function EarlierStrip({ columns, columnWidth, onReveal }: Props) {
  if (!columns.some((c) => c.above.length > 0)) return null;
  const cell = "sticky top-14 row-start-2 h-6 self-start border-b bg-card";
  return (
    <>
      <div aria-hidden className={cn(cell, "left-0 z-30 col-start-1 border-r")} />
      {columns.map((c, i) => (
        <div key={c.date} className={cn(cell, "z-20 min-w-0 border-r last:border-r-0")} style={{ gridColumn: i + 2 }}>
          <Cue date={c.date} hidden={c.above} edge="earlier" columnWidth={columnWidth} onReveal={onReveal} />
        </div>
      ))}
    </>
  );
}

/** The footer under the scroller, lined up with the columns on screen. Its room is always kept, so nothing moves. */
export function LaterStrip({ columns, columnWidth, onReveal, offset }: Props & { offset: number }) {
  return (
    <div className="relative h-7 shrink-0 overflow-hidden border-t bg-card">
      <div aria-hidden className="absolute inset-y-0 left-0 w-16 border-r" />
      {columns.map((c, i) =>
        c.below.length > 0 ? (
          <div key={c.date} className="absolute inset-y-0 flex items-center" style={{ left: offset + i * columnWidth, width: columnWidth }}>
            <Cue date={c.date} hidden={c.below} edge="later" columnWidth={columnWidth} onReveal={onReveal} />
          </div>
        ) : null,
      )}
    </div>
  );
}
