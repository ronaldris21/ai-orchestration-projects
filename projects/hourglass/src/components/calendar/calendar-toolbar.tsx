"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { calendarHref, shiftDate, VIEWS, type CalendarView, type SlotMinutes } from "@/lib/calendar/nav";
import { useFormat } from "@/lib/format/provider";
import type { WeekStart } from "@/lib/time";
import { cn } from "@/lib/utils";
import { DateRangePicker } from "./date-range-picker";
import { IconTip } from "./icon-tip";
import { SettingsPopover } from "./settings-popover";

const VIEW_LABEL: Record<CalendarView, string> = { week: "Week", day: "Day" };

type Props = {
  view: CalendarView;
  date: string;
  today: string;
  weekStartsOn: WeekStart;
  slot: SlotMinutes;
  totalSeconds: number;
  onPick: (view: CalendarView, date: string) => void;
  onSlot: (slot: SlotMinutes) => void;
};

/** One row: the Week/Day switch, settings, the date field, previous and next, and the total of what is shown. */
export function CalendarToolbar({ view, date, today, weekStartsOn, slot, totalSeconds, onPick, onSlot }: Props) {
  const fmt = useFormat();
  const steps = [
    { name: `Previous ${view}`, by: -1, Icon: ChevronLeft },
    { name: `Next ${view}`, by: 1, Icon: ChevronRight },
  ] as const;
  return (
    <div className="flex min-h-9 shrink-0 items-center gap-1 sm:gap-2" data-testid="calendar-toolbar" data-ux="toolbar">
      <ToggleGroup aria-label="View" variant="outline" size="sm" spacing={1} value={[view]} onValueChange={(v) => v[0] && onPick(v[0] as CalendarView, date)}>
        {VIEWS.map((v) => (
          <ToggleGroupItem key={v} value={v} className="h-8 text-sm max-sm:px-2">
            {VIEW_LABEL[v]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <SettingsPopover slot={slot} onSlot={onSlot} />
      <DateRangePicker view={view} date={date} today={today} weekStartsOn={weekStartsOn} onPick={onPick} />
      <div className="flex items-center gap-1">
        {steps.map(({ name, by, Icon }) => (
          <IconTip key={by} label={name}>
            <Link href={calendarHref(view, shiftDate(view, date, by), slot)} aria-label={name} className={cn(buttonVariants({ variant: "outline", size: "icon" }))}>
              <Icon aria-hidden />
            </Link>
          </IconTip>
        ))}
      </div>
      <p className="ml-auto hidden items-baseline gap-2 text-sm whitespace-nowrap text-muted-foreground sm:flex">
        {VIEW_LABEL[view]} total
        <span data-testid="calendar-total" className="text-base font-semibold text-foreground tabular-nums">
          {fmt.duration(totalSeconds)}
        </span>
      </p>
    </div>
  );
}
