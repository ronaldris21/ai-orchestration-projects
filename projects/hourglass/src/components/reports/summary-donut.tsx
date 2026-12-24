"use client";

import { useId, useState } from "react";
import { SliceTextures, textureFill } from "@/components/reports/slice-textures";
import { useFormat } from "@/lib/format/provider";
import { donutSlices, foldShares } from "@/lib/reports/chart";
import { formatPercent } from "@/lib/reports/percent";
import type { Group } from "@/lib/reports/summary-url";
import { cn } from "@/lib/utils";
import type { SummaryGroup } from "@/server/reports";

const GROUP_NAMES: Record<Group, string> = { project: "project", client: "client", user: "user", tag: "tag" };
/** A circle of this radius has a circumference of 100, so dash lengths are percentages. */
const RADIUS = 100 / (2 * Math.PI);
const GAP = 0.5;

type Props = { groups: SummaryGroup[]; totalSeconds: number; grouping: Group };

/** A project keeps its own colour; other groups take the chart palette in order. Missing and folded groups are grey. */
function sliceColor(grouping: Group, group: { key: string | null; color?: string | null }, i: number): string {
  if (group.key === null || group.key === "other") return "var(--muted-foreground)";
  if (grouping === "project") return group.color ?? "var(--muted-foreground)";
  return `var(--chart-${(i % 5) + 1})`;
}

export function SummaryDonut({ groups, totalSeconds, grouping }: Props) {
  const fmt = useFormat();
  // Kept to word characters: the ids are read back through url(#…).
  const id = useId().replace(/\W/g, "");
  const [active, setActive] = useState<number | null>(null);
  const shares = foldShares(groups);
  const slices = donutSlices(shares.map((g) => g.seconds));
  /** The ring is then shared out by the rows' sum, while each percentage stays a share of the real total. */
  const overlapping = grouping === "tag" && groups.reduce((n, g) => n + g.seconds, 0) > totalSeconds;
  const items = shares.map((g, i) => ({
    key: g.key === null ? "none" : `key:${g.key}`,
    name: g.label,
    client: g.secondary,
    color: sliceColor(grouping, g, i),
    duration: fmt.duration(g.seconds),
    percent: formatPercent(g.seconds, totalSeconds),
    ...slices[i]!,
  }));
  const shown = active === null ? undefined : items[active];

  return (
    <div data-testid="summary-donut" className="flex min-w-0 flex-col gap-4 rounded-lg border bg-card p-4 shadow-xs">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold">By {GROUP_NAMES[grouping]}</h2>
        {overlapping && <p className="text-xs text-muted-foreground">Tags overlap. Slices compare tags; % is of total time.</p>}
      </div>
      <div className="relative mx-auto size-48" onPointerLeave={() => setActive(null)}>
        <svg role="img" aria-label={`Share of time by ${GROUP_NAMES[grouping]}`} viewBox="0 0 42 42" className="size-full -rotate-90">
          <SliceTextures id={id} colors={items.map((item) => item.color)} />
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
              stroke={textureFill(id, i)}
              onPointerEnter={() => setActive(i)}
              onClick={() => setActive(i)}
            />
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
            <svg aria-hidden viewBox="0 0 4 4" className="size-3 shrink-0 rounded-xs">
              <rect width="4" height="4" fill={textureFill(id, i)} />
            </svg>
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
