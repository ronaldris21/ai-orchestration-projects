"use client";

import { CalendarDays, ChevronDown } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { calendarHref, dateFieldLabel, PRESETS, presetTarget, visibleDates, type CalendarView } from "@/lib/calendar/nav";
import type { Slot } from "@/lib/calendar/zoom";
import type { WeekStart } from "@/lib/time";
import { cn } from "@/lib/utils";
import { Months } from "./months";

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
 * in a month keeps the view, so in Week view it selects that day's whole week.
 */
export function DatePicker({ view, date, today, weekStartsOn, slot }: Props) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const selectedDay = useRef<HTMLButtonElement>(null);
  const label = dateFieldLabel(view, date, today, weekStartsOn);
  const go = (target: { view: CalendarView; date?: string }) => {
    setOpen(false);
    router.push(calendarHref(target.view, target.date, slot), { scroll: false });
  };

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={<Button variant="outline" className="min-w-0 flex-1 justify-start gap-2 px-2 sm:px-3 md:w-56 md:flex-none" />}
        data-ux="date-trigger"
        aria-label={`Select dates: ${label}`}
      >
        <CalendarDays className="text-muted-foreground max-sm:hidden" />
        <FieldText label={label} today={today} />
        <ChevronDown className="ml-auto text-muted-foreground max-sm:hidden" />
      </PopoverTrigger>
      <PopoverContent aria-label="Choose dates" initialFocus={selectedDay} className="w-auto flex-col overflow-y-auto md:flex-row">
        <div role="group" aria-label="Presets" className="grid shrink-0 grid-cols-2 gap-1 border-b p-2 md:flex md:w-32 md:flex-col md:border-r md:border-b-0">
          {PRESETS.map((preset) => (
            <Button
              key={preset}
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={label === preset}
              onClick={() => go(presetTarget(preset, today))}
              className={cn("justify-start", label === preset && "bg-accent text-accent-foreground")}
            >
              {preset}
            </Button>
          ))}
        </div>
        <Months
          selected={visibleDates(view, date, weekStartsOn)}
          anchor={date}
          today={today}
          weekStartsOn={weekStartsOn}
          wholeWeek={view === "week"}
          selectedRef={selectedDay}
          onPick={(picked) => go({ view, date: picked })}
        />
      </PopoverContent>
    </Popover>
  );
}
