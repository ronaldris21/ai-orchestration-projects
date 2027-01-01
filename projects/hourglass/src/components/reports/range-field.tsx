"use client";

import { useState } from "react";
import { DateField } from "@/components/dates/date-field";
import { useFormat } from "@/lib/format/provider";
import type { SummaryPreset } from "@/lib/reports/ranges";
import { useSummaryNav } from "./report-nav";

/** The range in words. Across two years both ends carry theirs, so "Dec 1 – Nov 29" can't be read as backwards. */
export function rangeLabel(fmt: ReturnType<typeof useFormat>, { from, to, today }: { from: string; to: string; today: string }) {
  if (from === to) return fmt.date(from, { year: true });
  if (from.slice(0, 4) !== to.slice(0, 4)) return `${fmt.date(from, { year: true })} – ${fmt.date(to, { year: true })}`;
  return `${fmt.date(from)} – ${fmt.date(to, { year: to.slice(0, 4) !== today.slice(0, 4) })}`;
}

/** Summary's and Detailed's date control: a preset, or a first and a last day picked in the months. */
export function RangeField({ presets, today }: { presets: SummaryPreset[]; today: string }) {
  const { params, go } = useSummaryNav();
  const fmt = useFormat();
  /** The first day of a free range, while the last is still to be picked. */
  const [start, setStart] = useState<string | null>(null);
  const { from, to } = params;
  const preset = presets.find((p) => p.from === from && p.to === to);
  const range = rangeLabel(fmt, { from, to, today });

  function pickDay(day: string) {
    if (!start) {
      setStart(day);
      return false;
    }
    const [first, last] = start <= day ? [start, day] : [day, start];
    go({ ...params, from: first, to: last });
    return true;
  }

  return (
    <DateField
      label={`Select dates: ${preset ? `${preset.label}, ` : ""}${range}`}
      className="max-md:basis-full md:min-w-56 lg:max-w-72"
      iconsOnPhone
      triggerData={{ "data-from": from, "data-to": to, "data-preset": preset?.name ?? "custom" }}
      presets={presets.map((p) => ({ name: p.label, pressed: p === preset, onPick: () => go({ ...params, from: p.from, to: p.to }) }))}
      months={{ isSelected: (day) => (start ? day === start : day >= from && day <= to), anchor: to, today, weekStartsOn: fmt.weekStartsOn, wholeWeek: false }}
      onPickDay={pickDay}
      typed={{ labels: ["From", "To"], values: [from, to], onApply: ([first, last]) => go({ ...params, from: first!, to: last! }) }}
      onClose={() => setStart(null)}
      hint={start ? `From ${fmt.date(start, { year: true })}. Now pick the last day.` : "Pick the first day, then the last day."}
    >
      {/* From 1024px up a name and a range too wide for the field take two short lines, as in the Calendar: the filters keep their row. */}
      <span className="contents lg:flex lg:min-w-0 lg:flex-wrap lg:items-center lg:gap-x-2 lg:leading-4">
        <span className="truncate tabular-nums">{preset?.label ?? range}</span>
        {preset && <span className="truncate font-normal text-muted-foreground tabular-nums max-md:hidden">{range}</span>}
      </span>
    </DateField>
  );
}
