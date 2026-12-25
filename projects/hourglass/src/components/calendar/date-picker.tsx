"use client";

import { useRouter } from "next/navigation";
import { DateField } from "@/components/dates/date-field";
import { calendarHref, dateFieldLabel, namedWeekDays, PRESETS, presetTarget, visibleDates, type CalendarView } from "@/lib/calendar/nav";
import type { Slot } from "@/lib/calendar/zoom";
import type { WeekStart } from "@/lib/time";

type Props = { view: CalendarView; date: string; today: string; weekStartsOn: WeekStart; slot: Slot };

/**
 * A week with a name shows its days beside it, as the reports do; where the two don't fit one line they take two. In a
 * range, ", 2026" is dropped on a phone when it is this year and the only one.
 */
function FieldText({ label, days, today }: { label: string; days: string | null; today: string }) {
  const year = `, ${today.slice(0, 4)}`;
  const short = label.endsWith(year) && !/, \d{4} –/.test(label);
  return (
    <span data-testid="calendar-range" aria-live="polite" className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-left leading-4 tabular-nums">
      <span className="truncate">
        {short ? label.slice(0, -year.length) : label}
        {short && <span className="max-sm:sr-only">{year}</span>}
      </span>
      {days && (
        <>
          {" "}
          <span className="truncate font-normal text-muted-foreground">{days}</span>
        </>
      )}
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
  const days = label === "This week" || label === "Last week" ? namedWeekDays(date, today, weekStartsOn) : null;
  const go = (target: { view: CalendarView; date?: string }) => router.push(calendarHref(target.view, target.date, slot), { scroll: false });

  return (
    <DateField
      label={`Select dates: ${days ? `${label}, ${days}` : label}`}
      className="md:w-auto md:max-w-65 md:min-w-56"
      presets={PRESETS.map((name) => ({ name, pressed: label === name, onPick: () => go(presetTarget(name, today)) }))}
      months={{ isSelected: (day) => shown.includes(day), anchor: date, today, weekStartsOn, wholeWeek: view === "week" }}
      onPickDay={(picked) => {
        go({ view, date: picked });
        return true;
      }}
      typed={{ labels: ["Go to date"], values: [date], onApply: ([typed]) => go({ view, date: typed }) }}
    >
      <FieldText label={label} days={days} today={today} />
    </DateField>
  );
}
