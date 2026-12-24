"use client";

import { useState } from "react";
import { useFormat } from "@/lib/format/provider";
import { donutSlices, foldOther, sliceColors } from "@/lib/reports/chart";
import { formatPercent } from "@/lib/reports/percent";
import type { Group } from "@/lib/reports/summary-url";
import { cn } from "@/lib/utils";
import type { SummaryGroup } from "@/server/reports";

const GROUP_NAMES: Record<Group, string> = { project: "project", client: "client", user: "user", tag: "tag" };
/** A circle of this radius has a circumference of 100, so dash lengths are percentages. */
const RADIUS = 100 / (2 * Math.PI);
const GAP = 0.5;
/** A slice this large has room for its number on the ring. */
const NUMBERED_SHARE = 6;

type Props = { groups: SummaryGroup[]; totalSeconds: number; grouping: Group };

/** The ring's parts: the largest groups, then the rest together. */
function useSlices({ groups, totalSeconds, grouping }: Props) {
  const fmt = useFormat();
  const { shown, rest } = foldOther(groups);
  const parts = shown.map((g) => ({ key: g.key === null ? "none" : `key:${g.key}`, named: g.key, name: g.label, client: g.secondary, seconds: g.seconds, color: g.color }));
  if (rest.length) parts.push({ key: "other", named: null, name: "Other", client: `${rest.length} more`, seconds: rest.reduce((n, g) => n + g.seconds, 0), color: null });
  const slices = donutSlices(parts.map((p) => p.seconds));
  const hues = sliceColors(parts.map((p) => p.named));
  return parts.map((p, i) => ({
    ...p,
    number: i + 1,
    color: grouping === "project" ? (p.color ?? "var(--muted-foreground)") : hues[i]!,
    duration: fmt.duration(p.seconds),
    percent: formatPercent(p.seconds, totalSeconds),
    ...slices[i]!,
  }));
}

type Slice = ReturnType<typeof useSlices>[number];
type Active = { active: number | null; setActive: (i: number | null) => void };

export function SummaryDonut(props: Props) {
  const { groups, totalSeconds, grouping } = props;
  const fmt = useFormat();
  const [active, setActive] = useState<number | null>(null);
  const items = useSlices(props);
  /** The ring is then shared out by the rows' sum, while each percentage stays a share of the real total. */
  const overlapping = grouping === "tag" && groups.reduce((n, g) => n + g.seconds, 0) > totalSeconds;

  return (
    <div data-testid="summary-donut" className="flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-4 shadow-xs">
      <div className="flex flex-col gap-1">
        <h2 className="text-sm font-medium">By {GROUP_NAMES[grouping]}</h2>
        {overlapping && <p className="text-xs text-muted-foreground">Tags overlap. Slices compare tags; % is of total time.</p>}
      </div>
      <Ring items={items} label={`Share of time by ${GROUP_NAMES[grouping]}`} total={fmt.duration(totalSeconds)} active={active} setActive={setActive} />
      <Legend items={items} active={active} setActive={setActive} />
    </div>
  );
}

function Ring({ items, label, total, active, setActive }: Active & { items: Slice[]; label: string; total: string }) {
  return (
    <div className="relative mx-auto size-48" onPointerLeave={() => setActive(null)}>
      <svg role="img" aria-label={label} viewBox="0 0 42 42" className="size-full">
        <g transform="rotate(-90 21 21)">
          {items.map((item, i) => (
            <circle
              key={item.key}
              data-testid="donut-slice"
              cx="21"
              cy="21"
              r={RADIUS}
              fill="none"
              strokeWidth={active === i ? 7 : 6}
              strokeDasharray={`${items.length > 1 ? Math.max(item.share - GAP, item.share / 2) : item.share} 100`}
              strokeDashoffset={-item.offset}
              style={{ stroke: item.color }}
              onPointerEnter={() => setActive(i)}
              onClick={() => setActive(i)}
            />
          ))}
        </g>
        {items.map((item) => item.share >= NUMBERED_SHARE && <SliceNumber key={item.key} item={item} />)}
      </svg>
      <Center item={active === null ? undefined : items[active]} total={total} />
    </div>
  );
}

/** The slice's legend number, on the middle of its arc: it ties the two together without color. */
function SliceNumber({ item }: { item: Slice }) {
  const angle = ((item.offset + item.share / 2) / 100) * 2 * Math.PI;
  const [x, y] = [21 + RADIUS * Math.sin(angle), 21 - RADIUS * Math.cos(angle)];
  return (
    <g aria-hidden className="pointer-events-none">
      <circle cx={x} cy={y} r="1.9" className="fill-card" />
      <text x={x} y={y} textAnchor="middle" dominantBaseline="central" fontSize="2.4" className="fill-foreground font-semibold">
        {item.number}
      </text>
    </g>
  );
}

function Legend({ items, active, setActive }: Active & { items: Slice[] }) {
  return (
    <ul aria-label="Chart legend" tabIndex={0} className="max-h-72 overflow-y-auto rounded-sm text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring">
      {items.map((item, i) => (
        <li
          key={item.key}
          data-testid="donut-legend-row"
          className={cn("flex items-center gap-2 rounded-sm px-1 py-1", active === i && "bg-accent/60")}
          onPointerEnter={() => setActive(i)}
          onPointerLeave={() => setActive(null)}
        >
          <span className="flex size-5 shrink-0 items-center justify-center rounded-full border-2 text-[11px] leading-none tabular-nums" style={{ borderColor: item.color }}>
            {item.number}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate" title={item.name}>
              {item.name}
            </span>
            {item.client !== null && (
              <span className="block truncate text-muted-foreground" title={item.client}>
                {item.client}
              </span>
            )}
          </span>
          <span className="shrink-0 tabular-nums">{item.duration}</span>
          <span className="w-12 shrink-0 text-right text-muted-foreground tabular-nums">{item.percent}</span>
        </li>
      ))}
    </ul>
  );
}

/** The hole of the ring: the report's total, or the tooltip of the slice under the pointer, so it covers nothing. */
function Center({ item, total }: { item: { name: string; duration: string; percent: string } | undefined; total: string }) {
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-center tabular-nums">
      {item ? (
        <div role="tooltip" data-testid="donut-tooltip" className="w-28 text-xs">
          <div className="truncate font-medium">{item.name}</div>
          <div className="text-sm font-semibold">{item.duration}</div>
          <div className="text-muted-foreground">{item.percent}</div>
        </div>
      ) : (
        <span className="text-sm font-semibold">{total}</span>
      )}
    </div>
  );
}
