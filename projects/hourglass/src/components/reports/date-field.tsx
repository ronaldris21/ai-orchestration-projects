"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useRef, useState } from "react";
import { compact, DatePopover, Months, Presets } from "@/components/calendar/date-picker";
import { useReportState } from "@/components/reports/report-state";
import { UpdatingIndicator } from "@/components/reports/summary-updating";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { useFormat } from "@/lib/format/provider";
import { shiftRange } from "@/lib/reports/ranges";
import { isCivilDate } from "@/lib/reports/summary-url";
import { addDays, startOfWeekDate } from "@/lib/time";

type Preset = { name: string; label: string; from: string; to: string };
type Props = { presets: Preset[]; today: string };

/**
 * The reports' date control: previous, the date field, next. From `lg` up it sits at the end of the page's title row;
 * below that it is its own row under the tabs.
 */
function DateRow({ label, unit, onStep, canStep, children }: { label: string; unit: string; onStep: (by: 1 | -1) => void; canStep: (by: 1 | -1) => boolean; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} className="relative flex w-full items-center gap-1 sm:gap-2 lg:absolute lg:top-4 lg:right-4 lg:w-auto">
      <UpdatingIndicator />
      {children}
      <Button type="button" variant="outline" size="icon" className="size-9" aria-label={`Previous ${unit}`} disabled={!canStep(-1)} onClick={() => onStep(-1)}>
        <ChevronLeft />
      </Button>
      <Button type="button" variant="outline" size="icon" className="size-9" aria-label={`Next ${unit}`} disabled={!canStep(1)} onClick={() => onStep(1)}>
        <ChevronRight />
      </Button>
    </div>
  );
}

/** Typed dates for a range the grids are slow to reach. Each valid change applies at once, as the old fields did. */
function TypedRange({ from, to, onApply }: { from: string; to: string; onApply: (from: string, to: string) => void }) {
  const [draft, setDraft] = useState({ from, to, served: `${from}${to}` });
  const [error, setError] = useState<string | null>(null);
  if (draft.served !== `${from}${to}`) setDraft({ from, to, served: `${from}${to}` });

  function change(field: "from" | "to", value: string) {
    const next = { ...draft, [field]: value };
    setDraft(next);
    if (!isCivilDate(next.from) || !isCivilDate(next.to)) return;
    if (next.from > next.to) return setError("The start date must not be after the end date.");
    setError(null);
    onApply(next.from, next.to);
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="grid grid-cols-2 gap-2">
        {(["from", "to"] as const).map((field) => (
          <div key={field} className="flex flex-col gap-1">
            <Label htmlFor={`range-${field}`} className="text-xs">
              {field === "from" ? "From" : "To"}
            </Label>
            <Input id={`range-${field}`} type="date" value={draft[field]} min="2000-01-01" max="2100-12-31" aria-invalid={error !== null || undefined} onChange={(e) => change(field, e.target.value)} />
          </div>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/** A free range on the grids: the first click is one end, the second the other. */
function RangeGrids({ from, to, today, initial, onApply }: { from: string; to: string; today: string; initial: React.RefObject<HTMLDivElement | null>; onApply: (from: string, to: string) => void }) {
  const { weekStartsOn } = useFormat();
  const [first, setFirst] = useState<string | null>(null);
  const isSelected = (d: string) => (first ? d === first : d >= from && d <= to);
  const pick = (day: string) => {
    if (!first) return setFirst(day);
    setFirst(null);
    onApply(day < first ? day : first, day < first ? first : day);
  };
  return (
    <>
      <Months date={to} today={today} weekStartsOn={weekStartsOn} isSelected={isSelected} wholeWeek={false} initial={initial} onPick={pick} />
      <p role="status" className="px-3 pb-2 text-xs text-muted-foreground">
        {first ? "Now pick the last day." : "Pick the first day, then the last."}
      </p>
    </>
  );
}

/** What both date fields hold: the popup, its grids, and the preset that names what is on screen. */
function useDateField(presets: Preset[], isShown: (preset: Preset) => boolean) {
  const [open, setOpen] = useState(false);
  const grids = useRef<HTMLDivElement>(null);
  const active = presets.find(isShown) ?? null;
  const list = (onPick: (preset: Preset) => void) => (
    <Presets presets={presets.map((p) => ({ id: p.name, label: p.label }))} active={active?.name ?? null} onPick={(name) => onPick(presets.find((p) => p.name === name)!)} />
  );
  return { open, setOpen, grids, active, list };
}

/** Summary and Detailed: presets and a free range in one field. */
export function RangeField({ presets, today }: Props) {
  const fmt = useFormat();
  const { params, go } = useReportState();
  const { open, setOpen, grids, active, list } = useDateField(presets, (p) => p.from === params.from && p.to === params.to);
  // A range across two years names both, on a phone too: "Dec 1 – Nov 29" alone reads backwards.
  const sameYear = params.from.slice(0, 4) === params.to.slice(0, 4);
  const range = sameYear ? fmt.dateRange(params.from, params.to, new Date(`${today}T12:00:00Z`)) : `${fmt.date(params.from, { year: true })} – ${fmt.date(params.to, { year: true })}`;
  const shown = active?.label ?? range;
  const apply = (from: string, to: string) => go({ ...params, from, to });

  return (
    <DateRow label="Period" unit="period" canStep={(by) => shiftRange(params, by) !== null} onStep={(by) => go({ ...params, ...shiftRange(params, by)! })}>
      <DatePopover
        open={open}
        onOpenChange={setOpen}
        label={`Date range: ${active ? `${active.label}, ${range}` : range}`}
        grids={grids}
        data={{ "data-preset": active?.name ?? "custom", "data-from": params.from, "data-to": params.to }}
        content={
          <>
            {list((preset) => {
              setOpen(false);
              apply(preset.from, preset.to);
            })}
            <div className="flex flex-col">
              <RangeGrids
                from={params.from}
                to={params.to}
                today={today}
                initial={grids}
                onApply={(from, to) => {
                  setOpen(false);
                  apply(from, to);
                }}
              />
              <div className="border-t p-3">
                <TypedRange from={params.from} to={params.to} onApply={apply} />
              </div>
            </div>
          </>
        }
      >
        <span className="truncate">{sameYear ? compact(shown) : shown}</span>
        {active && <span className="hidden font-normal whitespace-nowrap text-muted-foreground xl:inline">{range}</span>}
      </DatePopover>
    </DateRow>
  );
}

/** Weekly: a whole week in the same field. */
export function WeekField({ presets, today }: Props) {
  const fmt = useFormat();
  const { params, go } = useReportState();
  const { weekStartsOn } = fmt;
  const week = startOfWeekDate(params.from, weekStartsOn);
  const { open, setOpen, grids, active, list } = useDateField(presets, (p) => p.from === week);
  const pickWeek = (day: string) => {
    const from = startOfWeekDate(day, weekStartsOn);
    setOpen(false);
    go({ ...params, from, to: addDays(from, 6) });
  };
  // Two text nodes, split before ", yyyy": the browser shapes each on its own, and the baselines have this split.
  const [last, year] = fmt.date(params.to, { year: true }).split(/(?=,)/);

  return (
    <DateRow label="Week" unit="week" canStep={(by) => isCivilDate(addDays(params.from, by * 7))} onStep={(by) => pickWeek(addDays(params.from, by * 7))}>
      <DatePopover
        open={open}
        onOpenChange={setOpen}
        label={`Week: ${fmt.date(params.from)} – ${fmt.date(params.to, { year: true })}, select dates`}
        grids={grids}
        content={
          <>
            {list((preset) => pickWeek(preset.from))}
            <Months date={params.from} today={today} weekStartsOn={weekStartsOn} isSelected={(d) => startOfWeekDate(d, weekStartsOn) === week} wholeWeek initial={grids} onPick={pickWeek} />
          </>
        }
      >
        <span data-testid="week-label" aria-live="polite" className="truncate">
          {`${fmt.date(params.from)} – ${last}`}
          {year}
        </span>
        {active && <span className="hidden font-normal whitespace-nowrap text-muted-foreground xl:inline">{active.label}</span>}
      </DatePopover>
    </DateRow>
  );
}
