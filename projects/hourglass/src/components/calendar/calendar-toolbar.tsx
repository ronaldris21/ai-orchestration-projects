"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { shiftDate, type CalendarView } from "@/lib/calendar/nav";
import type { Slot } from "@/lib/calendar/zoom";
import { useFormat } from "@/lib/format/provider";
import type { WeekStart } from "@/lib/time";
import { DatePicker } from "./date-picker";
import { ViewSwitch } from "./view-switch";
import { ZoomControl } from "./zoom-control";

type Props = {
  view: CalendarView;
  date: string;
  today: string;
  weekStartsOn: WeekStart;
  total: number;
  slot: Slot;
  onSlot: (slot: Slot) => void;
  onGo: (view: CalendarView, date?: string) => void;
};

/** One row: the view, the zoom and settings, then the range's total, the date field and previous/next. */
export function CalendarToolbar({ view, date, today, weekStartsOn, total, slot, onSlot, onGo }: Props) {
  const fmt = useFormat();
  const step = (direction: 1 | -1) => onGo(view, shiftDate(view, date, direction));
  return (
    <div className="flex h-9 shrink-0 items-center gap-1 sm:gap-2" data-testid="calendar-toolbar" data-ux="toolbar">
      <h1 className="sr-only lg:not-sr-only lg:mr-2 lg:text-base lg:font-semibold">Calendar</h1>
      <ViewSwitch view={view} onChange={(to) => onGo(to, date)} />
      <ZoomControl slot={slot} onChange={onSlot} />
      <p data-testid="calendar-total" className="ml-auto hidden items-baseline gap-2 text-sm whitespace-nowrap text-muted-foreground md:flex">
        {view === "week" ? "Week total" : "Day total"}
        <span className="font-semibold text-foreground tabular-nums">{fmt.duration(total)}</span>
      </p>
      <div className="flex min-w-0 flex-1 items-center gap-1 sm:gap-2 max-md:justify-end md:ml-2 md:flex-none">
        <DatePicker view={view} date={date} today={today} weekStartsOn={weekStartsOn} onGo={onGo} />
        <Button type="button" variant="outline" size="icon-lg" className="size-9 max-sm:w-7" aria-label={`Previous ${view}`} title={`Previous ${view}`} onClick={() => step(-1)}>
          <ChevronLeft />
        </Button>
        <Button type="button" variant="outline" size="icon-lg" className="size-9 max-sm:w-7" aria-label={`Next ${view}`} title={`Next ${view}`} onClick={() => step(1)}>
          <ChevronRight />
        </Button>
      </div>
    </div>
  );
}
