"use client";

import { useRouter } from "next/navigation";
import { DateField } from "@/components/dates/date-field";
import { calendarHref, dateFieldLabel, PRESETS, presetTarget, visibleDates, type CalendarView } from "@/lib/calendar/nav";
import type { Slot } from "@/lib/calendar/zoom";
import type { WeekStart } from "@/lib/time";

type Props = { view: CalendarView; date: string; today: string; weekStartsOn: WeekStart; slot: Slot };

/** ", 2026" is dropped on a phone when it is this year: the field stays on one line. */
function FieldText({ label, today }: { label: string; today: string }) {
  const year = `, ${today.slice(0, 4)}`;
  const short = label.endsWith(year);
  return (
    <span data-testid="calendar-range" aria-live="polite" className="truncate tabular-nums">
      {short ? label.slice(0, -year.length) : label}
      {short && <span className="max-sm:sr-only">{year}</span>}
    </span>
  );
}

/**
 * The date field: it names the range on screen and opens the picker. A preset sets the view with the dates; a day picked
 * in a month, or typed, keeps the view, so in Week view it selects that day's whole week.
 */
export function DatePicker({ view, date, today, weekStartsOn, slot }: Props) {
  const router = useRouter();
  const label = dateFieldLabel(view, date, today, weekStartsOn);
  const shown = visibleDates(view, date, weekStartsOn);
  const go = (target: { view: CalendarView; date?: string }) => router.push(calendarHref(target.view, target.date, slot), { scroll: false });

  return (
    <DateField
      label={`Select dates: ${label}`}
      className="md:w-56"
      presets={PRESETS.map((name) => ({ name, pressed: label === name, onPick: () => go(presetTarget(name, today)) }))}
      months={{ isSelected: (day) => shown.includes(day), anchor: date, today, weekStartsOn, wholeWeek: view === "week" }}
      onPickDay={(picked) => {
        go({ view, date: picked });
        return true;
      }}
      typed={{ labels: ["Go to date"], values: [date], onApply: ([typed]) => go({ view, date: typed }) }}
    >
      <FieldText label={label} today={today} />
    </DateField>
  );
}
