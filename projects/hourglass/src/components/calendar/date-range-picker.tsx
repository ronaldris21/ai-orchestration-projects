"use client";

import { DatePicker } from "@/components/dates/date-picker";
import { visibleDates, type CalendarView } from "@/lib/calendar/nav";
import { presets, rangeName } from "@/lib/calendar/range";
import type { WeekStart } from "@/lib/time";

type Props = {
  view: CalendarView;
  date: string;
  today: string;
  weekStartsOn: WeekStart;
  /** No date means "now". */
  onPick: (view: CalendarView, date?: string) => void;
  className?: string;
};

/** The calendar's date field: four presets, and in Week view a day picks its whole week. */
export function DateRangePicker({ view, date, today, weekStartsOn, onPick, className }: Props) {
  const label = rangeName(view, date, today, weekStartsOn);
  const shown = new Set(visibleDates(view, date, weekStartsOn));
  return (
    <DatePicker
      label={label}
      textTestId="calendar-range"
      anchor={date}
      today={today}
      weekStartsOn={weekStartsOn}
      weekly={view === "week"}
      selected={(day) => shown.has(day)}
      presets={presets(today).map((p) => ({ label: p.label, current: p.label === label, pick: () => onPick(p.view, p.date) }))}
      onDay={(day) => {
        onPick(view, day);
        return true;
      }}
      className={className}
    />
  );
}
