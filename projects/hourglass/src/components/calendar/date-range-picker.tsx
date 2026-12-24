"use client";

import { DatePopover, type DateSelection } from "@/components/ui/date-popover";
import { activePreset, presets, rangeLabel, visibleDates, type CalendarView } from "@/lib/calendar/nav";
import type { WeekStart } from "@/lib/time";

type Props = {
  view: CalendarView;
  date: string;
  today: string;
  weekStartsOn: WeekStart;
  onPick: (view: CalendarView, date: string) => void;
};

/** The calendar's date field. In Week view a click picks the whole week. */
export function DateRangePicker({ view, date, today, weekStartsOn, onPick }: Props) {
  const active = activePreset(view, date, today, weekStartsOn);
  const label = active?.name ?? rangeLabel(view, date, weekStartsOn);
  const week = visibleDates("week", date, weekStartsOn);
  const selection: DateSelection = view === "day" ? { mode: "day", day: date } : { mode: "week", from: week[0]!, to: week[6]! };
  const shortcuts = presets(today);

  return (
    <DatePopover
      selection={selection}
      today={today}
      weekStartsOn={weekStartsOn}
      label={
        <span data-testid="calendar-range" aria-live="polite" className="truncate">
          {label}
        </span>
      }
      accessibleLabel={label}
      shortcuts={shortcuts.map((p) => ({ id: p.name, name: p.name }))}
      activeShortcut={active?.name ?? null}
      onShortcut={(id) => {
        const picked = shortcuts.find((p) => p.name === id)!;
        onPick(picked.view, picked.date);
      }}
      onPick={(day) => onPick(view, day)}
    />
  );
}
