"use client";

import { ChartColumn, ChevronLeft, ChevronRight, Table2 } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { Formatter } from "@/lib/format";
import { useFormat } from "@/lib/format/provider";
import { Button } from "@/components/ui/button";
import { axisTicks, axisYears, barAt, bucketLabel, monthName, spansYears, tickLabel, weekdayName, type ChartUnit } from "@/lib/reports/chart";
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
/** More bars than this are thinner than a finger on a phone, so the reading also gets Previous and Next there. */
const STEPPED_OVER = 11;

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

/**
 * Which bar is being read. A finger's reading stays after it lifts, so a press anywhere outside the chart is what
 * puts it away; a mouse also does by leaving the plot.
 */
function useReading() {
  const card = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState<number | null>(null);
  useEffect(() => {
    if (active === null) return;
    const outside = (event: Event) => {
      if (!card.current?.contains(event.target as Node)) setActive(null);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [active]);
  return { card, active, setActive };
}

type Reading = Pick<ReturnType<typeof useReading>, "active" | "setActive">;

/** Moves the reading a bar at a time, on a phone where the columns are thin. */
function Steppers({ count, setActive }: { count: number; setActive: Reading["setActive"] }) {
  const step = (by: number) => setActive((at) => (at === null ? (by > 0 ? 0 : count - 1) : Math.min(count - 1, Math.max(0, at + by))));
  return (
    <div className="flex gap-1 sm:hidden">
      <Button variant="outline" size="icon" className="size-9" aria-label="Previous" data-step onClick={() => step(-1)}>
        <ChevronLeft />
      </Button>
      <Button variant="outline" size="icon" className="size-9" aria-label="Next" data-step onClick={() => step(1)}>
        <ChevronRight />
      </Button>
    </div>
  );
}

type ChartProps = { unit: ChartUnit; buckets: SummaryBucket[]; totals: React.ReactNode };

/** The report's totals, then time per day, week or month: as bars, or as the same numbers in a table. */
export function SummaryBarChart({ unit, buckets, totals }: ChartProps) {
  const [table, setTable] = useState(false);
  const title = `Time per ${unit}`;
  const { card, active, setActive } = useReading();

  return (
    <div ref={card} data-testid="summary-chart" data-unit={unit} className="flex h-64 flex-col gap-2 rounded-lg border bg-card p-4 shadow-xs max-sm:h-96 max-sm:px-2">
      {totals}
      <div className="flex min-h-8 flex-wrap items-center gap-x-4 gap-y-1">
        <h2 className="text-sm font-medium">{title}</h2>
        {!table && (
          <ul className="flex gap-4 text-xs text-muted-foreground max-sm:order-last max-sm:basis-full">
            <Legend label="Billable" fill={BILLABLE_FILL} />
            <Legend label="Non-billable" fill={NON_BILLABLE_FILL} />
          </ul>
        )}
        <div className="ml-auto flex items-center gap-2">
          {!table && buckets.length > STEPPED_OVER && <Steppers count={buckets.length} setActive={setActive} />}
          <Button variant="outline" size="sm" onClick={() => setTable((v) => !v)}>
            {table ? <ChartColumn aria-hidden /> : <Table2 aria-hidden />}
            {table ? "Show as chart" : "Show as table"}
          </Button>
        </div>
      </div>
      {table ? <BucketTable title={title} buckets={buckets} /> : <Bars title={title} unit={unit} buckets={buckets} active={active} setActive={setActive} />}
    </div>
  );
}

function BucketTable({ title, buckets }: { title: string; buckets: SummaryBucket[] }) {
  const fmt = useFormat();
  const withYear = spansYears(buckets);
  return (
    <div tabIndex={0} role="region" aria-label={`${title}, as a table`} className="min-h-0 flex-1 overflow-y-auto rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
      <table className="w-full text-xs tabular-nums">
        <thead className="sticky top-0 bg-card text-muted-foreground">
          <tr>
            <th scope="col" className="py-1 text-left font-medium">
              Period
            </th>
            <th scope="col" className="py-1 text-right font-medium">
              Total
            </th>
            <th scope="col" className="py-1 text-right font-medium">
              Billable
            </th>
          </tr>
        </thead>
        <tbody>
          {buckets.map((b) => (
            <tr key={b.from} className="border-t">
              <th scope="row" className="py-1 text-left font-normal">
                {bucketLabel(b, fmt, withYear)}
              </th>
              <td className="py-1 text-right">{fmt.duration(b.seconds)}</td>
              <td className="py-1 text-right">{fmt.duration(b.billableSeconds)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type BarsProps = { title: string; unit: ChartUnit; buckets: SummaryBucket[] } & Reading;

function Bars({ title, unit, buckets, active, setActive }: BarsProps) {
  const fmt = useFormat();
  const { bars, stop, setStop, onKeyDown } = useRovingBars(buckets.length);
  const ticks = axisTicks(buckets.reduce((n, b) => Math.max(n, b.seconds), 0));
  const top = ticks[ticks.length - 1]!;
  const shown = active === null ? undefined : buckets[active];
  const withYear = spansYears(buckets);
  // The whole plot is what is touched, so a column far thinner than a finger can still be read.
  const read = (event: PointerEvent<HTMLDivElement>) => {
    const { left, width } = event.currentTarget.getBoundingClientRect();
    setActive(barAt(event.clientX - left, width, buckets.length));
  };

  return (
    <div className="flex min-h-0 flex-1 gap-2 pt-1 sm:gap-4 sm:pr-2">
      <div aria-hidden className="relative mb-8 w-8 shrink-0 text-right text-xs text-muted-foreground tabular-nums">
        {ticks.map((t) => (
          <span key={t} className="absolute right-0 translate-y-1/2 leading-none" style={{ bottom: `${(t / top) * 100}%` }}>
            {tickLabel(t)}
          </span>
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div role="group" aria-label={title} className="relative min-h-0 flex-1" onPointerLeave={(e) => e.pointerType === "mouse" && setActive(null)}>
          {ticks.map((t) => (
            <div key={t} aria-hidden className="absolute inset-x-0 border-t" style={{ bottom: `${(t / top) * 100}%` }} />
          ))}
          <div className="relative flex h-full touch-pan-y" onPointerDown={read} onPointerMove={read}>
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
                  aria-label={`${bucketLabel(b, fmt, withYear)}: ${d.total} tracked, ${d.billable} billable, ${d.other} non-billable`}
                  onClick={() => setActive(i)}
                  onFocus={() => {
                    setStop(i);
                    setActive(i);
                  }}
                  // Not when focus goes to Previous or Next, which carry the reading on.
                  onBlur={(e) => !e.relatedTarget?.hasAttribute("data-step") && setActive(null)}
                  onKeyDown={(e) => onKeyDown(e, i)}
                  className={cn("flex h-full min-w-0 flex-1 flex-col items-center justify-end rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring", active === i && "bg-accent/60")}
                >
                  <Segment seconds={b.seconds - b.billableSeconds} top={top} fill={NON_BILLABLE_FILL} />
                  <Segment seconds={b.billableSeconds} top={top} fill={BILLABLE_FILL} />
                </button>
              );
            })}
          </div>
          {shown && <BarTooltip bucket={shown} withYear={withYear} position={(active! + 0.5) / buckets.length} />}
        </div>
        <AxisLabels unit={unit} buckets={buckets} />
      </div>
    </div>
  );
}

/** Sits over the bar at `position` (0 to 1) and slides within the plot, so it never leaves the card at either end. */
function BarTooltip({ bucket, withYear, position }: { bucket: SummaryBucket; withYear: boolean; position: number }) {
  const fmt = useFormat();
  const d = describe(bucket, fmt);
  return (
    <div
      role="tooltip"
      data-testid="chart-tooltip"
      className="pointer-events-none absolute top-0 z-10 rounded-md border bg-popover px-3 py-2 text-xs whitespace-nowrap text-popover-foreground shadow-md"
      style={{ left: `${position * 100}%`, transform: `translateX(-${position * 100}%)` }}
    >
      <div className="font-medium">{bucketLabel(bucket, fmt, withYear)}</div>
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

/** Every label that fits: each `narrow`th on a phone, each `wide`th from `lg` up. */
function AxisLabels({ unit, buckets }: { unit: ChartUnit; buckets: SummaryBucket[] }) {
  const narrow = Math.ceil(buckets.length / LABELS_NARROW);
  const wide = Math.ceil(buckets.length / LABELS_WIDE);
  const fmt = useFormat();
  // Months count their labels back from the last, so the newest month is always named.
  const anchor = unit === "month" ? buckets.length - 1 : 0;
  const shortOnPhone = unit === "day" && buckets.length <= 7;
  // Month names alone don't say the year. Days and weeks write their own dates, and the tooltip and table have it.
  const marked = unit === "month" && spansYears(buckets);
  const yearsEvery = (step: number) => axisYears(buckets, marked ? buckets.map((_, i) => i).filter((i) => (anchor - i) % step === 0) : []);
  const [narrowYears, wideYears] = [yearsEvery(narrow), yearsEvery(wide)];
  return (
    <div data-testid="chart-axis" aria-hidden className="relative h-8 shrink-0 text-center text-xs leading-4 text-muted-foreground">
      {buckets.map((b, i) =>
        (anchor - i) % narrow === 0 || (anchor - i) % wide === 0 ? (
          <span
            key={b.from}
            className={cn("absolute top-0 -translate-x-1/2 pt-1 whitespace-nowrap", (anchor - i) % narrow !== 0 && "max-lg:hidden", (anchor - i) % wide !== 0 && "lg:hidden")}
            style={{ left: `${((i + 0.5) / buckets.length) * 100}%` }}
          >
            {unit === "day" && buckets.length <= 7 && <span className="block leading-3">{weekdayName(b.from)}</span>}
            <span className={cn("block leading-3", shortOnPhone && "max-sm:hidden")}>{unit === "month" ? monthName(b.from) : fmt.axisDate(b.from)}</span>
            {/* A week of dates does not fit side by side on a phone: the day of the month does. */}
            {shortOnPhone && <span className="block leading-3 sm:hidden">{Number(b.from.slice(8))}</span>}
            <AxisYear narrow={narrowYears.get(i)} wide={wideYears.get(i)} />
          </span>
        ) : null,
      )}
    </div>
  );
}

/** The year under a month's name. A phone shows fewer labels than a wide screen, so each has its own. */
function AxisYear({ narrow, wide }: { narrow: string | undefined; wide: string | undefined }) {
  return (
    <>
      {narrow && <span className="block leading-3 lg:hidden">{narrow}</span>}
      {wide && <span className="block leading-3 max-lg:hidden">{wide}</span>}
    </>
  );
}
