"use client";

import { useRef, useState, type KeyboardEvent } from "react";
import type { Formatter } from "@/lib/format";
import { useFormat } from "@/lib/format/provider";
import { axisTicks, bucketLabel, monthName, tickLabel, weekdayName, type ChartUnit } from "@/lib/reports/chart";
import { cn } from "@/lib/utils";
import type { SummaryBucket } from "@/server/reports";

const BILLABLE_FILL = { backgroundColor: "var(--chart-1)" };
/** Striped as well as differently coloured, so the two series never differ by colour alone. */
const NON_BILLABLE_FILL = {
  backgroundImage: "repeating-linear-gradient(45deg, var(--chart-2) 0 4px, color-mix(in oklab, var(--chart-2) 55%, var(--card)) 4px 6px)",
};
/** How many axis labels fit on a phone and on a wide screen. */
const LABELS_NARROW = 7;
const LABELS_WIDE = 16;

const describe = (b: SummaryBucket, fmt: Formatter) => ({
  total: fmt.duration(b.seconds),
  billable: fmt.duration(b.billableSeconds),
  other: fmt.duration(b.seconds - b.billableSeconds),
});

/** One tab stop for the whole chart; the arrow keys walk the bars. */
function useRovingBars(count: number) {
  const bars = useRef<(HTMLButtonElement | null)[]>([]);
  const [stop, setStop] = useState(0);
  function onKeyDown(event: KeyboardEvent, i: number) {
    const next = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: count - 1 }[event.key];
    if (next === undefined || next < 0 || next >= count) return;
    event.preventDefault();
    bars.current[next]?.focus();
  }
  return { bars, stop: stop < count ? stop : 0, setStop, onKeyDown };
}

export function SummaryBarChart({ unit, buckets }: { unit: ChartUnit; buckets: SummaryBucket[] }) {
  const fmt = useFormat();
  const [active, setActive] = useState<number | null>(null);
  const { bars, stop, setStop, onKeyDown } = useRovingBars(buckets.length);
  const ticks = axisTicks(buckets.reduce((n, b) => Math.max(n, b.seconds), 0));
  const top = ticks[ticks.length - 1]!;
  const title = `Time per ${unit}`;
  const shown = active === null ? undefined : buckets[active];

  return (
    <div data-testid="summary-chart" data-unit={unit} className="flex h-44 flex-col gap-2 border-t px-4 pt-3 pb-1">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <h2 className="text-sm font-medium">{title}</h2>
        <ul className="flex gap-4 text-xs text-muted-foreground">
          <Legend label="Billable" fill={BILLABLE_FILL} />
          <Legend label="Non-billable" fill={NON_BILLABLE_FILL} />
        </ul>
      </div>
      <div className="flex min-h-0 flex-1 gap-4 pr-2">
        <div aria-hidden className="relative mb-8 w-8 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
          {ticks.map((t) => (
            <span key={t} className="absolute right-0 translate-y-1/2 leading-none" style={{ bottom: `${(t / top) * 100}%` }}>
              {tickLabel(t)}
            </span>
          ))}
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <div role="group" aria-label={title} className="relative min-h-0 flex-1" onPointerLeave={() => setActive(null)}>
            {ticks.map((t) => (
              <div key={t} aria-hidden className="absolute inset-x-0 border-t" style={{ bottom: `${(t / top) * 100}%` }} />
            ))}
            <div className="relative flex h-full">
              {buckets.map((b, i) => {
                const d = describe(b, fmt);
                return (
                  <button
                    key={b.from}
                    ref={(el) => {
                      bars.current[i] = el;
                    }}
                    type="button"
                    data-testid="chart-bar"
                    tabIndex={i === stop ? 0 : -1}
                    aria-label={`${bucketLabel(b, fmt, unit)}: ${d.total} tracked, ${d.billable} billable, ${d.other} non-billable`}
                    onPointerEnter={() => setActive(i)}
                    onClick={() => setActive(i)}
                    onFocus={() => {
                      setStop(i);
                      setActive(i);
                    }}
                    onBlur={() => setActive(null)}
                    onKeyDown={(e) => onKeyDown(e, i)}
                    className={cn(
                      "flex h-full min-w-0 flex-1 flex-col items-center justify-end rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      active === i && "bg-accent/60",
                    )}
                  >
                    <Segment seconds={b.seconds - b.billableSeconds} top={top} fill={NON_BILLABLE_FILL} />
                    <Segment seconds={b.billableSeconds} top={top} fill={BILLABLE_FILL} />
                  </button>
                );
              })}
            </div>
            {shown && <BarTooltip bucket={shown} unit={unit} position={(active! + 0.5) / buckets.length} />}
          </div>
          <AxisLabels unit={unit} buckets={buckets} />
        </div>
      </div>
    </div>
  );
}

/** Sits over the bar at `position` (0 to 1) and slides within the plot, so it never leaves the card at either end. */
function BarTooltip({ bucket, unit, position }: { bucket: SummaryBucket; unit: ChartUnit; position: number }) {
  const fmt = useFormat();
  const d = describe(bucket, fmt);
  return (
    <div
      role="tooltip"
      data-testid="chart-tooltip"
      className="pointer-events-none absolute top-0 z-10 rounded-md border bg-popover px-3 py-2 text-xs whitespace-nowrap text-popover-foreground shadow-md"
      style={{ left: `${position * 100}%`, transform: `translateX(-${position * 100}%)` }}
    >
      <div className="font-medium">{bucketLabel(bucket, fmt, unit)}</div>
      <div className="tabular-nums">Total {d.total}</div>
      <div className="text-muted-foreground tabular-nums">Billable {d.billable}</div>
      <div className="text-muted-foreground tabular-nums">Non-billable {d.other}</div>
    </div>
  );
}

function Legend({ label, fill }: { label: string; fill: React.CSSProperties }) {
  return (
    <li className="flex items-center gap-1.5">
      <span aria-hidden className="size-2.5 rounded-xs" style={fill} />
      {label}
    </li>
  );
}

function Segment({ seconds, top, fill }: { seconds: number; top: number; fill: React.CSSProperties }) {
  if (seconds <= 0) return null;
  return <span aria-hidden className="block min-h-0.5 w-3/4 max-w-10 shrink-0" style={{ ...fill, height: `${(seconds / top) * 100}%` }} />;
}

/** Seven days on a phone have no room for the month under each, so there the day's number stands alone. */
function DateLabel({ unit, date, count }: { unit: ChartUnit; date: string; count: number }) {
  const fmt = useFormat();
  if (unit === "month") return <span className="block leading-3">{monthName(date)}</span>;
  const tight = unit === "day" && count > 1 && count <= 7;
  return (
    <>
      <span className={cn("block leading-3", tight && "max-sm:hidden")}>{fmt.axisDate(date)}</span>
      {tight && <span className="block leading-3 sm:hidden">{Number(date.slice(8))}</span>}
    </>
  );
}

/** Every label that fits: each `narrow`th on a phone, each `wide`th from `lg` up. */
function AxisLabels({ unit, buckets }: { unit: ChartUnit; buckets: SummaryBucket[] }) {
  const narrow = Math.ceil(buckets.length / LABELS_NARROW);
  const wide = Math.ceil(buckets.length / LABELS_WIDE);
  return (
    <div aria-hidden className="relative h-8 shrink-0 text-center text-xs text-muted-foreground">
      {buckets.map((b, i) =>
        i % narrow === 0 || i % wide === 0 ? (
          <span
            key={b.from}
            className={cn("absolute top-0 -translate-x-1/2 pt-1 whitespace-nowrap", i % narrow !== 0 && "max-lg:hidden", i % wide !== 0 && "lg:hidden")}
            style={{ left: `${((i + 0.5) / buckets.length) * 100}%` }}
          >
            {unit === "day" && buckets.length <= 7 && <span className="block leading-3">{weekdayName(b.from)}</span>}
            <DateLabel unit={unit} date={b.from} count={buckets.length} />
          </span>
        ) : null,
      )}
    </div>
  );
}
