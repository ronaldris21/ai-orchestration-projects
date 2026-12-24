"use client";

import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { parseISO, subMonths } from "date-fns";
import { CalendarDays } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { activePreset, presets, rangeLabel, visibleDates, type CalendarView } from "@/lib/calendar/nav";
import type { WeekStart } from "@/lib/time";

type Props = {
  view: CalendarView;
  date: string;
  today: string;
  weekStartsOn: WeekStart;
  onPick: (view: CalendarView, date: string) => void;
};

// react-day-picker works on the browser's Date objects: a civil date is that day's local midnight, whatever the user's zone setting.
const toDay = (civil: string) => parseISO(civil);
const pad = (n: number) => String(n).padStart(2, "0");
const toCivil = (day: Date) => `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;

const DAY_NAME = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });

/** The date field and its popover: shortcuts beside two months. In Week view a click picks the whole week. */
export function DateRangePicker({ view, date, today, weekStartsOn, onPick }: Props) {
  const [open, setOpen] = useState(false);
  const active = activePreset(view, date, today, weekStartsOn);
  const label = active?.name ?? rangeLabel(view, date, weekStartsOn);
  const pick = (nextView: CalendarView, nextDate: string) => {
    setOpen(false);
    onPick(nextView, nextDate);
  };

  return (
    <Popover open={open} onOpenChange={setOpen} modal="trap-focus">
      <PopoverTrigger
        render={<Button variant="outline" size="sm" className="min-w-0 shrink justify-start tabular-nums sm:min-w-44" />}
        data-ux="date-trigger"
        aria-label={`Date range: ${label}`}
      >
        <CalendarDays data-icon="inline-start" aria-hidden className="max-[420px]:hidden" />
        <span data-testid="calendar-range" aria-live="polite" className="truncate">
          {label}
        </span>
      </PopoverTrigger>
      <PopoverContent
        aria-label="Choose dates"
        // The calendar takes the focus itself (autoFocus): it starts on the date on screen, as in the ARIA date picker pattern.
        initialFocus={false}
        className="w-auto flex-col overflow-y-auto sm:flex-row"
      >
        <ToggleGroup
          aria-label="Shortcuts"
          value={active ? [active.name] : []}
          spacing={1}
          className="w-full flex-wrap border-b p-2 sm:w-32 sm:flex-col sm:flex-nowrap sm:items-stretch sm:border-r sm:border-b-0"
        >
          {presets(today).map((p) => (
            <ToggleGroupItem key={p.name} value={p.name} onClick={() => pick(p.view, p.date)} className="justify-start">
              {p.name}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Days view={view} date={date} today={today} weekStartsOn={weekStartsOn} onPick={pick} />
        <PopoverPrimitive.Close className="sr-only">Close date picker</PopoverPrimitive.Close>
      </PopoverContent>
    </Popover>
  );
}

function Days({ view, date, today, weekStartsOn, onPick }: Props) {
  const shared = {
    autoFocus: true,
    showOutsideDays: false,
    // "March 11", not "March 11th": the name has to hold the number on the button (WCAG 2.5.3).
    labels: { labelDayButton: (day: Date) => DAY_NAME.format(day) },
    numberOfMonths: 2,
    // The month on screen is on the right, with the one before it on the left: a time tracker looks back.
    defaultMonth: subMonths(toDay(date), 1),
    today: toDay(today),
    weekStartsOn,
    className: "self-center [--cell-size:--spacing(8)]",
  } as const;
  const choose = (_: unknown, day: Date) => onPick(view, toCivil(day));
  if (view === "day") return <Calendar {...shared} mode="single" selected={toDay(date)} onSelect={choose} />;
  const week = visibleDates("week", date, weekStartsOn);
  return (
    <Calendar
      {...shared}
      mode="range"
      selected={{ from: toDay(week[0]!), to: toDay(week[6]!) }}
      onSelect={choose}
      classNames={{ week: "mt-1 flex w-full rounded-md hover:bg-muted" }}
    />
  );
}
