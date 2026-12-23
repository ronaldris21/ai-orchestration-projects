"use client";

import { useState } from "react";
import { donutSlices } from "@/lib/reports/chart";
import { formatPercent } from "@/lib/reports/percent";
import type { Group } from "@/lib/reports/summary-url";
import { formatDuration } from "@/lib/time";
import { cn } from "@/lib/utils";
import type { SummaryGroup } from "@/server/reports";

/** Shades of the text colour, each at 3:1 or better on a card in both themes, alternating so neighbours differ. */
const NEUTRALS = [75, 48, 95, 60, 85].map((share) => `color-mix(in oklab, var(--foreground) ${share}%, var(--card))`);
const GROUP_NAMES: Record<Group, string> = { project: "project", client: "client", user: "user", tag: "tag" };
/** A circle of this radius has a circumference of 100, so dash lengths are percentages. */
const RADIUS = 100 / (2 * Math.PI);
const GAP = 0.5;

type Props = { groups: SummaryGroup[]; totalSeconds: number; grouping: Group };

export function SummaryDonut({ groups, totalSeconds, grouping }: Props) {
  const [active, setActive] = useState<number | null>(null);
  const slices = donutSlices(groups.map((g) => g.seconds));
  const items = groups.map((g, i) => ({
    key: g.key === null ? "none" : `key:${g.key}`,
    name: g.secondary === null ? g.label : `${g.label} · ${g.secondary}`,
    color: grouping === "project" ? (g.color ?? "var(--muted-foreground)") : NEUTRALS[i % NEUTRALS.length]!,
    duration: formatDuration(g.seconds, "full"),
    percent: formatPercent(g.seconds, totalSeconds),
    ...slices[i]!,
  }));
  const shown = active === null ? undefined : items[active];

  return (
    <div data-testid="summary-donut" className="flex min-w-0 flex-col gap-4 rounded-lg border bg-card p-4 shadow-xs">
      <h2 className="text-sm font-medium">By {GROUP_NAMES[grouping]}</h2>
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
        </svg>
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm font-semibold tabular-nums">
          {formatDuration(totalSeconds, "full")}
        </div>
        {shown && (
          <div
            role="tooltip"
            data-testid="donut-tooltip"
            className="pointer-events-none absolute top-full left-1/2 z-10 max-w-64 -translate-x-1/2 rounded-md border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md"
          >
            <div className="truncate font-medium">{shown.name}</div>
            <div className="whitespace-nowrap tabular-nums">
              {shown.duration} · {shown.percent}
            </div>
          </div>
        )}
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
            <span className="min-w-0 flex-1 truncate" title={item.name}>
              {item.name}
            </span>
            <span className="shrink-0 tabular-nums">{item.duration}</span>
            <span className="w-12 shrink-0 text-right text-muted-foreground tabular-nums">{item.percent}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
