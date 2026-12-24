import { ArrowDown, ArrowUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { clockLabel } from "@/lib/calendar/zoom";
import { cn } from "@/lib/utils";
import { LONG_DAY, noon } from "./day-header";
import type { DaySpan } from "./use-grid-viewport";

type CueProps = { date: string; hidden: readonly DaySpan[]; edge: "earlier" | "later"; onReveal: (span: DaySpan) => void };

/** Sits on the top or bottom edge of one day's column and says how many entries are past it and when the nearest starts. */
function Cue({ date, hidden, edge, onReveal }: CueProps) {
  const nearest = hidden[0];
  if (!nearest) return null;
  const count = hidden.reduce((n, s) => n + s.count, 0);
  const text = `${count > 1 ? `${count} · ` : ""}${clockLabel(Math.floor(nearest.minute))}`;
  const label = `${text}, ${edge} ${count === 1 ? "entry" : "entries"} on ${LONG_DAY.format(noon(date))}`;
  return (
    <Button type="button" variant="outline" size="xs" aria-label={label} title={label} onClick={() => onReveal(nearest)} className="pointer-events-auto rounded-full border-primary bg-popover font-semibold text-primary tabular-nums shadow-md">
      {edge === "earlier" ? <ArrowUp /> : <ArrowDown />}
      {text}
    </Button>
  );
}

type Props = { index: number; date: string; above: readonly DaySpan[]; below: readonly DaySpan[]; onReveal: (span: DaySpan) => void };

/** A column's off-screen cues, stuck to the top (under the header) and the bottom of the grid. */
export function DayCues({ index, date, above, below, onReveal }: Props) {
  const place = "pointer-events-none sticky z-10 row-start-3 flex min-w-0 justify-center";
  return (
    <>
      <div className={cn(place, "top-14 self-start pt-1")} style={{ gridColumn: index + 2 }}>
        <Cue date={date} hidden={above} edge="earlier" onReveal={onReveal} />
      </div>
      <div className={cn(place, "bottom-0 self-end pb-1")} style={{ gridColumn: index + 2 }}>
        <Cue date={date} hidden={below} edge="later" onReveal={onReveal} />
      </div>
    </>
  );
}
