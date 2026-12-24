"use client";

import { useState } from "react";
import { useFormat } from "@/lib/format/provider";
import { categoricalSliceColors, donutSlices, foldGroups, MAX_SLICES, OTHER_SLICE } from "@/lib/reports/chart";
import { formatPercent } from "@/lib/reports/percent";
import type { Group } from "@/lib/reports/summary-url";
import { cn } from "@/lib/utils";
import type { SummaryGroup } from "@/server/reports";

const GROUP_NAMES: Record<Group, string> = { project: "project", client: "client", user: "user", tag: "tag" };
/** A circle of this radius has a circumference of 100, so dash lengths are percentages. */
const RADIUS = 100 / (2 * Math.PI);
const GAP = 0.5;

type Props = { groups: SummaryGroup[]; totalSeconds: number; grouping: Group };

export function SummaryDonut({ groups, totalSeconds, grouping }: Props) {
  const fmt = useFormat();
  const [active, setActive] = useState<number | null>(null);
  const folded = foldGroups(groups, (count, seconds) => ({ key: null, label: `Other (${count})`, color: null, secondary: null, seconds, billableSeconds: 0, children: [] }));
  const slices = donutSlices(folded.map((g) => g.seconds));
  const hues = categoricalSliceColors(folded.map((g) => g.key));
  /** The ring is then shared out by the rows' sum, while each percentage stays a share of the real total. */
  const overlapping = grouping === "tag" && groups.reduce((n, g) => n + g.seconds, 0) > totalSeconds;
  const items = folded.map((g, i) => ({
    key: g.key === null ? `none:${g.label}` : `key:${g.key}`,
    name: g.label,
    client: g.secondary,
    color: i === MAX_SLICES ? OTHER_SLICE : grouping === "project" ? (g.color ?? "var(--muted-foreground)") : hues[i]!,
    duration: fmt.duration(g.seconds),
    percent: formatPercent(g.seconds, totalSeconds),
    ...slices[i]!,
  }));
  const shown = active === null ? undefined : items[active];

  return (
    <div data-testid="summary-donut" className="flex min-w-0 flex-col gap-4 rounded-lg border bg-card p-4 shadow-xs">
      <div className="flex flex-col gap-1">
        <h2 className="text-sm font-medium">By {GROUP_NAMES[grouping]}</h2>
        {overlapping && <p className="text-xs text-muted-foreground">Tags overlap. Slices compare tags; % is of total time.</p>}
      </div>
      <div className="relative mx-auto size-48" onPointerLeave={() => setActive(null)}>
        <svg role="img" aria-label={`Share of time by ${GROUP_NAMES[grouping]}`} viewBox="0 0 42 42" className="size-full -rotate-90">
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
          {items.map((item, i) => (
            <SliceNumber key={item.key} number={i + 1} middle={item.offset + item.share / 2} share={item.share} />
          ))}
        </svg>
        <Center item={shown} total={fmt.duration(totalSeconds)} />
      </div>
      <ul aria-label="Chart legend" tabIndex={0} className="max-h-60 overflow-y-auto rounded-sm text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {items.map((item, i) => (
          <li
            key={item.key}
            data-testid="donut-legend-row"
            className={cn("flex items-center gap-2 rounded-sm px-1 py-1", active === i && "bg-accent/60")}
            onPointerEnter={() => setActive(i)}
            onPointerLeave={() => setActive(null)}
          >
            <span aria-hidden className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: item.color }} />
            {/* The number ties the row to its slice without relying on color. */}
            <span aria-hidden className="w-3 shrink-0 text-muted-foreground tabular-nums">
              {i + 1}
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
    </div>
  );
}

/** A slice under this share of the ring has no room for its number; its legend row keeps it in order. */
const NUMBERED_FROM = 6;

/** The legend's number on its slice, upright on a disc of the card's color. */
function SliceNumber({ number, middle, share }: { number: number; middle: number; share: number }) {
  if (share < NUMBERED_FROM) return null;
  const angle = (middle / 100) * 2 * Math.PI;
  const x = 21 + RADIUS * Math.cos(angle);
  const y = 21 + RADIUS * Math.sin(angle);
  return (
    <g aria-hidden className="pointer-events-none" transform={`rotate(90 ${x} ${y})`}>
      <circle cx={x} cy={y} r="2.3" className="fill-card" />
      <text x={x} y={y} textAnchor="middle" dominantBaseline="central" fontSize="3" className="fill-foreground">
        {number}
      </text>
    </g>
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
