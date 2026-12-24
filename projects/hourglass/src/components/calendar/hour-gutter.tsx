import type { Slot } from "@/lib/calendar/zoom";
import { useFormat } from "@/lib/format/provider";
import { formatClock } from "@/lib/time";
import { cn } from "@/lib/utils";
import { clockLabel } from "./labels";

const HOURS = 25;
const HOUR_12 = Array.from({ length: HOURS }, (_, h) => `${h % 12 === 0 ? 12 : h % 12} ${h % 24 < 12 ? "AM" : "PM"}`);
const HOUR_24 = Array.from({ length: HOURS }, (_, h) => `${String(h % 24).padStart(2, "0")}:00`);
/** Sub-hour labels appear once their rows are far enough apart to read. */
const SUB_LABEL_ROW_PX = 24;
/** The closing "12 AM" sits above its line, and under this hour height it would print over "11 PM". */
const CLOSING_LABEL_HOUR_PX = 36;

type Props = { slot: Slot; scale: number; nowMinute: number | null };

function subLabels(slot: Slot, scale: number): number[] {
  if (slot >= 60 || slot * scale < SUB_LABEL_ROW_PX) return [];
  return Array.from({ length: 1440 / slot }, (_, i) => i * slot).filter((m) => m % 60 !== 0);
}

/** The times down the left edge, sticky while the days scroll sideways. */
export function HourGutter({ slot, scale, nowMinute }: Props) {
  const fmt = useFormat();
  const labels = fmt.wallClock("13:00").startsWith("13") ? HOUR_24 : HOUR_12;
  // A label under the "now" badge gives way to it.
  const underNow = (minute: number) => {
    const gap = nowMinute === null ? Infinity : (nowMinute - minute) * scale;
    return gap > -4 && gap < 28;
  };
  return (
    <div className="sticky left-0 z-10 border-r bg-card" style={{ height: 1440 * scale, gridColumn: 1, gridRow: 2 }} aria-hidden>
      {labels.map((label, h) => (
        <span
          key={h}
          data-testid="calendar-hour-label"
          className={cn(
            "absolute right-2 text-xs text-muted-foreground tabular-nums",
            h === HOURS - 1 ? "-translate-y-full" : "translate-y-1",
            (underNow(h * 60) || (h === HOURS - 1 && 60 * scale < CLOSING_LABEL_HOUR_PX)) && "invisible",
          )}
          style={{ top: h * 60 * scale }}
        >
          {label}
        </span>
      ))}
      {subLabels(slot, scale).map((m) => (
        <span key={m} className={cn("absolute right-2 translate-y-1 text-xs text-muted-foreground tabular-nums", underNow(m) && "invisible")} style={{ top: m * scale }}>
          :{formatClock(m).slice(3)}
        </span>
      ))}
      {nowMinute !== null && (
        <span className="absolute right-1 -translate-y-1/2 rounded-sm bg-destructive px-1 text-xs font-semibold text-destructive-foreground tabular-nums" style={{ top: nowMinute * scale }}>
          {clockLabel(nowMinute, fmt)}
        </span>
      )}
    </div>
  );
}
