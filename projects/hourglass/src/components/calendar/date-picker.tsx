"use client";

import { DateField } from "@/components/date-field/date-field";
import { visibleDates, type CalendarView } from "@/lib/calendar/nav";
import { activePreset, fieldLabel, presets } from "@/lib/calendar/picker";
import type { WeekStart } from "@/lib/time";

type Props = {
  view: CalendarView;
  date: string;
  today: string;
  weekStartsOn: WeekStart;
  /** A day or preset was picked; no date means "now", which keeps the URL right after midnight. */
  onSelect: (view: CalendarView, date?: string) => void;
};

/** The calendar's date field. In the week view a day picks its whole week. */
export function DatePicker({ view, date, today, weekStartsOn, onSelect }: Props) {
  const shown = { view, date, today, weekStartsOn };
  const range = visibleDates(view, date, weekStartsOn);
  const label = fieldLabel(shown);
  const active = activePreset(shown)?.label;
  return (
    <DateField
      label={label}
      name={`Select dates: ${label}`}
      labelTestId="calendar-range"
      today={today}
      weekStartsOn={weekStartsOn}
      from={range[0]!}
      to={range.at(-1)!}
      mode={view}
      presets={presets(today).map((p) => ({ label: p.label, active: p.label === active, onSelect: () => onSelect(p.view, p.current ? undefined : p.date) }))}
      onPick={(day) => onSelect(view, day)}
      align="end"
      className="w-56 max-sm:w-auto max-sm:min-w-0 max-sm:flex-1"
    />
  );
}
