import type { Slot } from "@/lib/calendar/zoom";
import { formatClock } from "@/lib/time";
import { cn } from "@/lib/utils";

const HOURS = 25;
const HOUR_LABELS = Array.from({ length: HOURS }, (_, h) => `${h % 12 === 0 ? 12 : h % 12} ${h % 24 < 12 ? "AM" : "PM"}`);
/** Sub-hour labels appear once their rows are far enough apart to read. */
const SUB_LABEL_ROW_PX = 24;

type Props = { slot: Slot; scale: number; nowMinute: number | null };

function subLabels(slot: Slot, scale: number): number[] {
  if (slot >= 60 || slot * scale < SUB_LABEL_ROW_PX) return [];
  return Array.from({ length: 1440 / slot }, (_, i) => i * slot).filter((m) => m % 60 !== 0);
}

/** The times down the left edge, sticky while the days scroll sideways. */
export function HourGutter({ slot, scale, nowMinute }: Props) {
  return (
    <div className="sticky left-0 z-10 border-r bg-card" style={{ height: 1440 * scale, gridColumn: 1, gridRow: 2 }} aria-hidden>
      {HOUR_LABELS.map((label, h) => (
        <span
          key={h}
          data-testid="calendar-hour-label"
          className={cn("absolute right-2 text-xs text-muted-foreground tabular-nums", h === HOURS - 1 ? "-translate-y-full" : "translate-y-1")}
          style={{ top: h * 60 * scale }}
        >
          {label}
        </span>
      ))}
      {subLabels(slot, scale).map((m) => (
        <span key={m} className="absolute right-2 translate-y-1 text-xs text-muted-foreground tabular-nums" style={{ top: m * scale }}>
          :{formatClock(m).slice(3)}
        </span>
      ))}
      {nowMinute !== null && (
        <span className="absolute right-1 -translate-y-1/2 rounded-sm bg-destructive px-1 text-xs font-semibold text-destructive-foreground tabular-nums" style={{ top: nowMinute * scale }}>
          {formatClock(Math.floor(nowMinute))}
        </span>
      )}
    </div>
  );
}
