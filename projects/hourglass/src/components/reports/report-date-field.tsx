"use client";

import { DateField } from "@/components/date-field/date-field";
import type { Formatter } from "@/lib/format";
import { useFormat } from "@/lib/format/provider";
import type { SummaryPreset } from "@/lib/reports/ranges";
import type { DateRange } from "@/lib/reports/summary-url";

type Props = { range: DateRange; presets: SummaryPreset[]; today: string; onChange: (range: DateRange) => void };

/** The range in the viewer's formats; one year, at the end, when both ends share it. */
function rangeText({ from, to }: DateRange, fmt: Formatter): string {
  if (from === to) return fmt.date(from, { year: true });
  return `${fmt.date(from, { year: from.slice(0, 4) !== to.slice(0, 4) })} – ${fmt.date(to, { year: true })}`;
}

/** The Summary and Detailed reports' date field: the report presets and any range of days. */
export function ReportDateField({ range, presets, today, onChange }: Props) {
  const fmt = useFormat();
  const active = presets.find((p) => p.from === range.from && p.to === range.to);
  const label = active?.label ?? rangeText(range, fmt);
  return (
    <DateField
      label={label}
      name={`Date range: ${label}`}
      labelTestId="date-range-label"
      today={today}
      weekStartsOn={fmt.weekStartsOn}
      from={range.from}
      to={range.to}
      mode="range"
      anchor="end"
      presets={presets.map((p) => ({ label: p.label, active: p === active, onSelect: () => onChange({ from: p.from, to: p.to }) }))}
      onPick={(from, to) => onChange({ from, to })}
      className="min-w-0 max-md:flex-1 md:min-w-52"
    />
  );
}
