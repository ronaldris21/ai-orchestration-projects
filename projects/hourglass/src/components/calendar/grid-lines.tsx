import type { Slot } from "@/lib/calendar/zoom";
import { cn } from "@/lib/utils";

const DAY_MINUTES = 1440;

/** The minutes that get a line: every hour, and every slot boundary inside the hour. */
function lineMinutes(slot: Slot): number[] {
  const step = Math.min(slot, 60);
  return Array.from({ length: DAY_MINUTES / step - 1 }, (_, i) => (i + 1) * step);
}

/** One layer behind all day columns: hour lines solid, sub-hour lines dashed. */
export function GridLines({ slot, scale, days }: { slot: Slot; scale: number; days: number }) {
  return (
    <div aria-hidden className="relative" style={{ gridColumn: `2 / span ${days}`, gridRow: 2 }}>
      {lineMinutes(slot).map((m) => (
        <div
          key={m}
          data-testid={m % 60 === 0 ? "calendar-hour-line" : "calendar-slot-line"}
          className={cn("absolute inset-x-0 border-t border-border", m % 60 !== 0 && "border-dashed")}
          style={{ top: m * scale }}
        />
      ))}
    </div>
  );
}
