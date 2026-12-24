"use client";

import { Radio } from "@base-ui/react/radio";
import { RadioGroup } from "@base-ui/react/radio-group";
import { ChevronLeft, ChevronRight, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { shiftDate, VIEWS, type CalendarView } from "@/lib/calendar/nav";
import { SLOT_MINUTES, slotLabel, type Slot } from "@/lib/calendar/zoom";
import { useFormat } from "@/lib/format/provider";
import type { WeekStart } from "@/lib/time";
import { DateRangePicker } from "./date-range-picker";

const VIEW_LABEL: Record<CalendarView, string> = { week: "Week", day: "Day" };

type Props = {
  view: CalendarView;
  date: string;
  today: string;
  weekStartsOn: WeekStart;
  /** Seconds tracked in the range on screen. */
  total: number;
  slot: Slot;
  onSlot: (slot: Slot) => void;
  onGo: (view: CalendarView, date?: string) => void;
};

/** One row: the page's name and the range's total, then view, settings, date field and arrows. The URL is the state. */
export function CalendarToolbar({ view, date, today, weekStartsOn, total, slot, onSlot, onGo }: Props) {
  const fmt = useFormat();
  return (
    <div className="flex min-h-9 flex-wrap items-center gap-x-6 gap-y-2" data-testid="calendar-toolbar" data-ux="toolbar">
      <div className="flex flex-1 items-baseline justify-between gap-6 sm:flex-none sm:justify-start">
        <h1 className="text-2xl font-semibold tracking-tight">Calendar</h1>
        <p data-testid="calendar-week-total" className="flex items-baseline gap-2">
          <span className="text-xs text-muted-foreground">{view === "week" ? "Week total" : "Day total"}</span>
          <span className="text-xl font-semibold tabular-nums">{fmt.duration(total)}</span>
        </p>
      </div>
      <div className="flex w-full items-center gap-1 sm:ml-auto sm:w-auto sm:gap-2">
        <ViewSwitch view={view} onChange={(v) => onGo(v, date)} />
        <Settings slot={slot} onSlot={onSlot} />
        <DateRangePicker view={view} date={date} today={today} weekStartsOn={weekStartsOn} onPick={onGo} className="min-w-0 flex-1 sm:w-60 sm:flex-none" />
        <div className="flex gap-1">
          {([-1, 1] as const).map((direction) => {
            const label = `${direction < 0 ? "Previous" : "Next"} ${view}`;
            return (
              <Button key={direction} variant="outline" size="icon" aria-label={label} title={label} onClick={() => onGo(view, shiftDate(view, date, direction))} className="size-8 sm:size-9">
                {direction < 0 ? <ChevronLeft /> : <ChevronRight />}
              </Button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function ViewSwitch({ view, onChange }: { view: CalendarView; onChange: (view: CalendarView) => void }) {
  return (
    <RadioGroup aria-label="View" value={view} onValueChange={(v) => onChange(v as CalendarView)} className="flex h-9 shrink-0 gap-0.5 rounded-md border border-input bg-card p-0.5">
      {VIEWS.map((v) => (
        <Radio.Root
          key={v}
          value={v}
          className="inline-flex cursor-pointer items-center rounded-sm px-2 text-sm font-medium text-muted-foreground transition-colors duration-(--duration-fast) outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring data-checked:bg-accent data-checked:text-accent-foreground data-checked:ring-1 data-checked:ring-primary data-checked:ring-inset sm:px-3"
        >
          {VIEW_LABEL[v]}
        </Radio.Root>
      ))}
    </RadioGroup>
  );
}

/** The calendar's one setting: how much time a grid row stands for. */
function Settings({ slot, onSlot }: { slot: Slot; onSlot: (slot: Slot) => void }) {
  return (
    <Popover>
      <PopoverTrigger aria-label="Calendar settings" title="Calendar settings" render={<Button variant="outline" size="icon" className="size-9" />}>
        <Settings2 />
      </PopoverTrigger>
      <PopoverContent aria-label="Calendar settings" className="w-48 p-1">
        <p aria-hidden className="px-2 py-1 text-xs font-medium text-muted-foreground">
          Time scale
        </p>
        <RadioGroup aria-label="Time scale" value={String(slot)} onValueChange={(v) => onSlot(Number(v) as Slot)} className="flex flex-col">
          {SLOT_MINUTES.map((s) => (
            <Radio.Root
              key={s}
              value={String(s)}
              className="group flex h-8 cursor-pointer items-center justify-between rounded-md px-2 text-sm outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset data-checked:font-semibold"
            >
              {slotLabel(s)} per row
              <span aria-hidden className="size-2 rounded-full group-data-checked:bg-primary" />
            </Radio.Root>
          ))}
        </RadioGroup>
      </PopoverContent>
    </Popover>
  );
}
