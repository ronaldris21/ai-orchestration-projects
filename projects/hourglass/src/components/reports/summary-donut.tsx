"use client";

import { useState } from "react";
import { useFormat } from "@/lib/format/provider";
import { donutSlices, foldSlices, sliceColors } from "@/lib/reports/chart";
import { formatPercent } from "@/lib/reports/percent";
import type { Group } from "@/lib/reports/summary-url";
import { cn } from "@/lib/utils";
import type { SummaryGroup } from "@/server/reports";

const GROUP_NAMES: Record<Group, string> = { project: "project", client: "client", user: "user", tag: "tag" };
/** A circle of this radius has a circumference of 100, so dash lengths are percentages. */
const RADIUS = 100 / (2 * Math.PI);
const GAP = 0.8;
/** A slice smaller than this has no room for its number; the legend still lists it in ring order. */
const NUMBERED_SHARE = 6;
const MUTED = "var(--muted-foreground)";

type Props = { groups: SummaryGroup[]; totalSeconds: number; grouping: Group };

type Item = { key: string; name: string; client: string | null; color: string; duration: string; percent: string; offset: number; share: number };

/** The report's groups as at most eight slices: the largest ones and, past eight, one "Other" for the rest. */
function useSlices({ groups, totalSeconds, grouping }: Props): Item[] {
  const fmt = useFormat();
  const { shown, rest } = foldSlices(groups.map((g) => g.seconds));
  const kept = shown.map((i) => groups[i]!);
  const hues = sliceColors(kept.map((g) => g.key));
  const rows = kept.map((g, i) => ({
    key: g.key === null ? "none" : `key:${g.key}`,
    name: g.label,
    client: g.secondary,
    color: grouping === "project" ? (g.color ?? MUTED) : hues[i]!,
    seconds: g.seconds,
  }));
  if (rest.length) rows.push({ key: "other", name: `Other (${rest.length})`, client: null, color: MUTED, seconds: rest.reduce((n, i) => n + groups[i]!.seconds, 0) });
  const slices = donutSlices(rows.map((r) => r.seconds));
  return rows.map(({ seconds, ...row }, i) => ({ ...row, duration: fmt.duration(seconds), percent: formatPercent(seconds, totalSeconds), ...slices[i]! }));
}

/** Where a slice's number sits: the middle of its arc, clockwise from the top, in percent of the ring's box. */
function labelPosition({ offset, share }: Item): React.CSSProperties {
  const angle = ((offset + share / 2) / 100) * 2 * Math.PI;
  const radius = (RADIUS / 42) * 100;
  return { left: `${50 + radius * Math.sin(angle)}%`, top: `${50 - radius * Math.cos(angle)}%` };
}

function SliceNumber({ n, color, className }: { n: number; color?: string; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("flex size-[18px] shrink-0 items-center justify-center rounded-full bg-card text-xs leading-none font-semibold tabular-nums", color && "border-2", className)}
      style={color ? { borderColor: color } : undefined}
    >
      {n}
    </span>
  );
}

export function SummaryDonut(props: Props) {
  const { groups, totalSeconds, grouping } = props;
  const fmt = useFormat();
  const [active, setActive] = useState<number | null>(null);
  const items = useSlices(props);
  /** The ring is then shared out by the rows' sum, while each percentage stays a share of the real total. */
  const overlapping = grouping === "tag" && groups.reduce((n, g) => n + g.seconds, 0) > totalSeconds;
  const shown = active === null ? undefined : items[active];

  return (
    <div data-testid="summary-donut" className="@container flex h-full min-w-0 flex-col gap-2 p-3">
      <h2 className="text-sm font-medium">By {GROUP_NAMES[grouping]}</h2>
      {overlapping && <p className="text-xs text-muted-foreground">Tags overlap. Slices compare tags; % is of total time.</p>}
      <div className="flex min-h-0 flex-col items-center gap-3 @[320px]:flex-row">
        <div className="relative size-36 shrink-0" onPointerLeave={() => setActive(null)}>
          <svg role="img" aria-label={`Share of time by ${GROUP_NAMES[grouping]}`} viewBox="0 0 42 42" className="size-full -rotate-90">
            {items.map((item, i) => (
              <circle
                key={item.key}
                data-testid="donut-slice"
                cx="21"
                cy="21"
                r={RADIUS}
                fill="none"
                strokeWidth={active === i ? 7.5 : 6.5}
                strokeDasharray={`${items.length > 1 ? Math.max(item.share - GAP, item.share / 2) : item.share} 100`}
                strokeDashoffset={-item.offset}
                style={{ stroke: item.color }}
                onPointerEnter={() => setActive(i)}
                onClick={() => setActive(i)}
              />
            ))}
          </svg>
          {items.map((item, i) =>
            item.share >= NUMBERED_SHARE ? (
              <span key={item.key} className="pointer-events-none absolute -translate-x-1/2 -translate-y-1/2" style={labelPosition(item)}>
                <SliceNumber n={i + 1} />
              </span>
            ) : null,
          )}
          <Center item={shown} total={fmt.duration(totalSeconds)} />
        </div>
        <ul aria-label="Chart legend" tabIndex={0} className="max-h-36 @[320px]:max-h-48 w-full min-w-0 overflow-y-auto rounded-sm text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring">
          {items.map((item, i) => (
            <li
              key={item.key}
              data-testid="donut-legend-row"
              className={cn("flex items-center gap-2 rounded-sm px-1 py-0.5", active === i && "bg-accent/60")}
              onPointerEnter={() => setActive(i)}
              onPointerLeave={() => setActive(null)}
            >
              <SliceNumber n={i + 1} color={item.color} />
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
              <span className="w-11 shrink-0 text-right text-muted-foreground tabular-nums">{item.percent}</span>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** The hole of the ring: the report's total, or the tooltip of the slice under the pointer, so it covers nothing. */
function Center({ item, total }: { item: { name: string; duration: string; percent: string } | undefined; total: string }) {
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-center tabular-nums">
      {item ? (
        <div role="tooltip" data-testid="donut-tooltip" className="w-24 text-xs">
          <div className="truncate font-medium">{item.name}</div>
          <div className="font-semibold">{item.duration}</div>
          <div className="text-muted-foreground">{item.percent}</div>
        </div>
      ) : (
        <span className="text-sm font-semibold">{total}</span>
      )}
    </div>
  );
}
