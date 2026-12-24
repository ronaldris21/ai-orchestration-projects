import { pxPerMinute, type Slot } from "@/lib/calendar/zoom";
import { useFormat } from "@/lib/format/provider";
import { cn } from "@/lib/utils";

const DAY_MINUTES = 1440;

const pad = (n: number) => String(n).padStart(2, "0");

/** "9 AM" on the hour and "9:15" between, or "09:00" and "09:15" for someone who reads the 24-hour clock. */
function timeText(minute: number, h24: boolean): string {
  const h = Math.floor(minute / 60) % 24;
  const m = pad(minute % 60);
  if (h24) return `${pad(h)}:${m}`;
  const hour = h % 12 || 12;
  return m === "00" ? `${hour} ${h < 12 ? "AM" : "PM"}` : `${hour}:${m}`;
}

/** The minutes that get a line: every hour, and every slot in between when the slot is under an hour. */
const lineMinutes = (slot: Slot) => Array.from({ length: DAY_MINUTES / Math.min(slot, 60) + 1 }, (_, i) => i * Math.min(slot, 60));

/** The times down the left side, stuck there while the days scroll sideways. */
export function HourGutter({ slot }: { slot: Slot }) {
  const ppm = pxPerMinute(slot);
  const h24 = useFormat().wallClock("13:00") === "13:00";
  return (
    <div className="sticky left-0 z-10 border-r bg-card" style={{ height: DAY_MINUTES * ppm, gridRow: 2, gridColumn: 1 }} aria-hidden>
      {lineMinutes(slot).map((minute) => {
        const hour = minute % 60 === 0;
        return (
          <span
            key={minute}
            data-testid={hour ? "calendar-hour-label" : "calendar-slot-label"}
            className={cn("absolute right-1 text-xs leading-4 tabular-nums", hour ? "font-medium text-foreground" : "text-muted-foreground", minute === DAY_MINUTES && "-translate-y-full")}
            style={{ top: minute * ppm }}
          >
            {timeText(minute, h24)}
          </span>
        );
      })}
    </div>
  );
}

/** One layer of lines under all the day columns: solid on the hour, dashed between. */
export function HourLines({ slot }: { slot: Slot }) {
  const ppm = pxPerMinute(slot);
  return (
    <div className="pointer-events-none relative" style={{ gridRow: 2, gridColumn: "2 / -1" }} aria-hidden>
      {lineMinutes(slot)
        .slice(0, -1)
        .map((minute) => (
          <div
            key={minute}
            data-testid="calendar-grid-line"
            data-line={minute % 60 === 0 ? "hour" : "slot"}
            className={cn("absolute inset-x-0 border-t", minute % 60 === 0 ? "border-solid border-input/50" : "border-dashed border-border")}
            style={{ top: minute * ppm }}
          />
        ))}
    </div>
  );
}
