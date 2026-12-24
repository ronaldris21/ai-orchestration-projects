"use client";

import { useState } from "react";
import { DateField } from "@/components/calendar/date-field";
import { useFormat } from "@/lib/format/provider";
import type { SummaryPreset } from "@/lib/reports/ranges";
import { useSummaryNav } from "./report-nav";

/** Summary's and Detailed's date control: a preset, or a first and a last day picked in the months. */
export function RangeField({ presets, today }: { presets: SummaryPreset[]; today: string }) {
  const { params, go } = useSummaryNav();
  const fmt = useFormat();
  /** The first day of a free range, while the last is still to be picked. */
  const [start, setStart] = useState<string | null>(null);
  const { from, to } = params;
  const preset = presets.find((p) => p.from === from && p.to === to);
  const range = from === to ? fmt.date(from, { year: true }) : fmt.dateRange(from, to, new Date(`${today}T12:00:00Z`));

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
      className="md:min-w-56"
      triggerData={{ "data-from": from, "data-to": to, "data-preset": preset?.name ?? "custom" }}
      presets={presets.map((p) => ({ name: p.label, pressed: p === preset, onPick: () => go({ ...params, from: p.from, to: p.to }) }))}
      months={{ isSelected: (day) => (start ? day === start : day >= from && day <= to), anchor: to, today, weekStartsOn: fmt.weekStartsOn, wholeWeek: false }}
      onPickDay={pickDay}
      onClose={() => setStart(null)}
      hint={start ? `From ${fmt.date(start, { year: true })}. Now pick the last day.` : "Pick the first day, then the last day."}
    >
      <span className="truncate tabular-nums">{preset?.label ?? range}</span>
      {preset && <span className="truncate font-normal text-muted-foreground tabular-nums max-md:hidden">{range}</span>}
    </DateField>
  );
}
