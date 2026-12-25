"use client";

import { useId, useState } from "react";
import { useFormat } from "@/lib/format/provider";
import type { Formatter } from "@/lib/format";
import { donutSlices, foldGroups, otherRow, QUIET_SLICE, sliceColors } from "@/lib/reports/chart";
import { formatPercent } from "@/lib/reports/percent";
import type { Group } from "@/lib/reports/summary-url";
import { cn } from "@/lib/utils";
import type { SummaryGroup } from "@/server/reports";

const GROUP_NAMES: Record<Group, string> = { project: "project", client: "client", user: "user", tag: "tag" };
/** A circle of this radius has a circumference of 100, so dash lengths are percentages. */
const RADIUS = 100 / (2 * Math.PI);
const GAP = 0.8;
/** Lighter than the quiet slice of "(No project)", so the two folded or unnamed slices are told apart. */
const OTHER_SLICE = "color-mix(in oklab, var(--muted-foreground) 45%, var(--card))";
/** A slice thinner than this (in percent) has no room for its number on the ring; the legend still has it. */
const NUMBERED_FROM = 6;

type Props = { groups: SummaryGroup[]; totalSeconds: number; grouping: Group };
/** What a slice is worth in words; none for the "Other" of tags, whose sum is no time (see `otherRow`). */
type Figures = { duration: string; percent: string } | null;
type Item = { key: string; name: string; client: string | null; color: string; figures: Figures; share: number; offset: number; again: boolean };

type Row = { key: string; id: string | null; name: string; client: string | null; seconds: number; labeled: boolean; own?: string | null };

/** One row per slice: the biggest groups, and the rest folded into "Other". */
function itemsOf({ groups, totalSeconds, grouping }: Props, fmt: Formatter): Item[] {
  const { shown, rest } = foldGroups(groups);
  const rows: Row[] = shown.map((g) => ({ key: g.key === null ? "none" : `key:${g.key}`, id: g.key, name: g.label, client: g.secondary, seconds: g.seconds, labeled: true, own: g.color }));
  if (rest.length) rows.push({ key: "other", id: null, client: null, ...otherRow(rest, grouping) });
  const slices = donutSlices(rows.map((r) => r.seconds));
  const series = sliceColors(rows.map((r) => r.id));
  const colors = rows.map((r, i) => (r.key === "other" ? OTHER_SLICE : grouping === "project" ? (r.own ?? QUIET_SLICE) : series[i]!));
  return rows.map((r, i) => ({
    key: r.key,
    name: r.name,
    client: r.client,
    color: colors[i]!,
    // Two projects can share a colour: the later one is hatched, so its slice and its row are still told apart.
    again: colors.indexOf(colors[i]!) < i,
    figures: r.labeled ? { duration: fmt.duration(r.seconds), percent: formatPercent(r.seconds, totalSeconds) } : null,
    ...slices[i]!,
  }));
}

export function SummaryDonut(props: Props) {
  const { groups, totalSeconds, grouping } = props;
  const fmt = useFormat();
  const [active, setActive] = useState<number | null>(null);
  /** The ring is then shared out by the rows' sum, while each percentage stays a share of the real total. */
  const overlapping = grouping === "tag" && groups.reduce((n, g) => n + g.seconds, 0) > totalSeconds;
  const items = itemsOf(props, fmt);
  const shown = active === null ? undefined : items[active];

  return (
    <div data-testid="summary-donut" className="flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-4 shadow-xs">
      <div className="flex flex-col gap-1">
        <h2 className="text-sm font-medium">By {GROUP_NAMES[grouping]}</h2>
        {overlapping && <p className="text-xs text-muted-foreground">Tags overlap. Slices compare tags; % is of total time.</p>}
      </div>
      <div className="relative mx-auto size-48" onPointerLeave={() => setActive(null)}>
        <Ring items={items} active={active} onActive={setActive} label={`Share of time by ${GROUP_NAMES[grouping]}`} />
        <Center item={shown} total={fmt.duration(totalSeconds)} />
      </div>
      <ul aria-label="Chart legend" className="text-xs">
        {items.map((item, i) => (
          <li
            key={item.key}
            data-testid="donut-legend-row"
            className={cn("flex items-center gap-2 rounded-sm px-1 py-1", active === i && "bg-accent/60")}
            onPointerEnter={() => setActive(i)}
            onPointerLeave={() => setActive(null)}
          >
            <span aria-hidden className={cn("flex size-5 shrink-0 items-center justify-center rounded-full border-2 text-xs font-semibold tabular-nums", item.again && "border-dashed")} style={{ borderColor: item.color }}>
              {i + 1}
            </span>
            <span className="min-w-0 flex-1">
              <span className="line-clamp-2 break-words" title={item.name}>
                {item.name}
              </span>
              {item.client !== null && (
                <span className="block truncate text-muted-foreground" title={item.client}>
                  {item.client}
                </span>
              )}
            </span>
            {item.figures && (
              <>
                <span className="shrink-0 tabular-nums">{item.figures.duration}</span>
                <span className="w-12 shrink-0 text-right text-muted-foreground tabular-nums">{item.figures.percent}</span>
              </>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The point on the ring half-way along a slice, from twelve o'clock clockwise. */
function middleOf({ offset, share }: Item) {
  const angle = ((offset + share / 2) / 100) * 2 * Math.PI - Math.PI / 2;
  return { x: 21 + RADIUS * Math.cos(angle), y: 21 + RADIUS * Math.sin(angle) };
}

/** The slices, set apart by gaps and numbered as in the legend, so they read without colour. */
function Ring({ items, active, onActive, label }: { items: Item[]; active: number | null; onActive: (i: number) => void; label: string }) {
  const hatch = useId();
  return (
    <svg role="img" aria-label={label} viewBox="0 0 42 42" className="size-full">
      <defs>
        {items.map(
          (item, i) =>
            item.again && (
              <pattern key={item.key} id={`${hatch}-${i}`} patternUnits="userSpaceOnUse" width="1.6" height="1.6" patternTransform="rotate(45)">
                <rect width="1.6" height="1.6" style={{ fill: item.color }} />
                <rect width="0.6" height="1.6" className="fill-card" />
              </pattern>
            ),
        )}
      </defs>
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
          transform="rotate(-90 21 21)"
          style={{ stroke: item.again ? `url(#${hatch}-${i})` : item.color }}
          onPointerEnter={() => onActive(i)}
          onClick={() => onActive(i)}
        />
      ))}
      {items.map((item, i) => {
        if (item.share < NUMBERED_FROM) return null;
        const at = middleOf(item);
        return (
          <g key={item.key} aria-hidden className="pointer-events-none">
            <circle cx={at.x} cy={at.y} r="2.1" className="fill-card" />
            <text x={at.x} y={at.y} textAnchor="middle" dominantBaseline="central" fontSize="2.8" className="fill-foreground font-semibold">
              {i + 1}
            </text>
          </g>
        );
      })}
    </svg>
  );
}

/** The hole of the ring: the report's total, or the tooltip of the slice under the pointer, so it covers nothing. */
function Center({ item, total }: { item: { name: string; figures: Figures } | undefined; total: string }) {
  return (
    <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-center tabular-nums">
      {item ? (
        <div role="tooltip" data-testid="donut-tooltip" className="w-28 text-xs">
          <div className="truncate font-medium">{item.name}</div>
          {item.figures && (
            <>
              <div className="text-sm font-semibold">{item.figures.duration}</div>
              <div className="text-muted-foreground">{item.figures.percent}</div>
            </>
          )}
        </div>
      ) : (
        <span className="text-sm font-semibold">{total}</span>
      )}
    </div>
  );
}
