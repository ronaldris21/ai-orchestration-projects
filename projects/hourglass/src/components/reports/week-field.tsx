"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { DateField } from "@/components/calendar/date-field";
import { Button } from "@/components/ui/button";
import { useFormat } from "@/lib/format/provider";
import { isCivilDate } from "@/lib/reports/summary-url";
import { addDays, startOfWeekDate } from "@/lib/time";
import { useWeeklyNav } from "./report-nav";

/** Weekly's date control: the same field, picking whole weeks, with the calendar's previous and next beside it. */
export function WeekField({ today }: { today: string }) {
  const { params, go } = useWeeklyNav();
  const fmt = useFormat();
  const { from, to } = params;
  const thisWeek = startOfWeekDate(today, fmt.weekStartsOn);
  const goTo = (first: string) => go({ ...params, from: first, to: addDays(first, 6) });
  // Two text nodes, split before ", yyyy": the browser shapes each on its own, and the baselines have this split.
  const [last, year] = fmt.date(to, { year: true }).split(/(?=,)/);
  const label = `${fmt.date(from)} – ${fmt.date(to, { year: true })}`;
  const arrow = "size-9 first:rounded-r-none last:-ml-px last:rounded-l-none";
  const [previous, next] = [addDays(from, -7), addDays(from, 7)];

  return (
    <div role="group" aria-label="Week" className="flex min-w-0 basis-full items-center gap-2 md:basis-auto">
      <DateField
        label={`Select dates: ${label}`}
        className="md:min-w-56"
        iconsOnPhone
        presets={[
          { name: "This week", pressed: from === thisWeek, onPick: () => goTo(thisWeek) },
          { name: "Last week", pressed: from === addDays(thisWeek, -7), onPick: () => goTo(addDays(thisWeek, -7)) },
        ]}
        months={{ isSelected: (day) => day >= from && day <= to, anchor: from, today, weekStartsOn: fmt.weekStartsOn, wholeWeek: true }}
        onPickDay={(day) => {
          goTo(startOfWeekDate(day, fmt.weekStartsOn));
          return true;
        }}
      >
        <span data-testid="week-label" aria-live="polite" className="truncate tabular-nums">
          {`${fmt.date(from)} – ${last}`}
          {year}
        </span>
      </DateField>
      <div className="flex shrink-0">
        <Button variant="outline" size="icon" className={arrow} aria-label="Previous week" disabled={!isCivilDate(previous)} onClick={() => goTo(previous)}>
          <ChevronLeft />
        </Button>
        <Button variant="outline" size="icon" className={arrow} aria-label="Next week" disabled={!isCivilDate(next)} onClick={() => goTo(next)}>
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
}
