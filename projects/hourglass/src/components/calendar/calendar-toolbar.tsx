import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { calendarHref, shiftDate, VIEWS, type CalendarView } from "@/lib/calendar/nav";
import type { Slot } from "@/lib/calendar/zoom";
import { useFormat } from "@/lib/format/provider";
import type { WeekStart } from "@/lib/time";
import { cn } from "@/lib/utils";
import { DatePicker } from "./date-picker";
import { SettingsMenu } from "./settings-menu";

const UNIT: Record<CalendarView, string> = { week: "week", day: "day" };
const VIEW_LABEL: Record<CalendarView, string> = { week: "Week", day: "Day" };

type Props = {
  view: CalendarView;
  date: string;
  today: string;
  weekStartsOn: WeekStart;
  slot: Slot;
  onSlot: (slot: Slot) => void;
  /** Seconds tracked in the range on screen. */
  total: number;
};

function ViewSwitch({ view, date, slot }: Pick<Props, "view" | "date" | "slot">) {
  return (
    <div role="group" aria-label="View" className="flex h-9 shrink-0 items-center rounded-md border border-input bg-card p-1">
      {VIEWS.map((v) => (
        <Link
          key={v}
          href={calendarHref(v, date, slot)}
          aria-current={v === view ? "page" : undefined}
          className={cn(
            "inline-flex h-7 items-center rounded-sm px-2 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background sm:px-3",
            v === view ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
          )}
        >
          {VIEW_LABEL[v]}
        </Link>
      ))}
    </div>
  );
}

function Arrows({ view, date, slot }: Pick<Props, "view" | "date" | "slot">) {
  const unit = UNIT[view];
  const arrow = cn(buttonVariants({ variant: "outline", size: "icon" }), "size-9 first:rounded-r-none last:-ml-px last:rounded-l-none");
  return (
    <div className="flex shrink-0">
      <Link href={calendarHref(view, shiftDate(view, date, -1), slot)} scroll={false} aria-label={`Previous ${unit}`} title={`Previous ${unit}`} className={arrow}>
        <ChevronLeft />
      </Link>
      <Link href={calendarHref(view, shiftDate(view, date, 1), slot)} scroll={false} aria-label={`Next ${unit}`} title={`Next ${unit}`} className={arrow}>
        <ChevronRight />
      </Link>
    </div>
  );
}

/**
 * One row: the Week/Day switch, settings, the date field, previous and next, then the total of what is on screen. A phone
 * has two: the total in two short lines beside the switch, and the date field with its arrows on a line of their own.
 */
export function CalendarToolbar({ view, date, today, weekStartsOn, slot, onSlot, total }: Props) {
  const fmt = useFormat();
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 lg:gap-x-3" data-testid="calendar-toolbar">
      <h1 className="sr-only text-lg font-semibold tracking-tight lg:not-sr-only lg:mr-1">Calendar</h1>
      <ViewSwitch view={view} date={date} slot={slot} />
      <SettingsMenu slot={slot} onSlot={onSlot} />
      <div className="flex min-w-0 flex-1 items-center gap-2 max-sm:order-last max-sm:basis-full md:flex-none lg:gap-3">
        <DatePicker view={view} date={date} today={today} weekStartsOn={weekStartsOn} slot={slot} />
        <Arrows view={view} date={date} slot={slot} />
      </div>
      <p className="flex basis-full items-baseline justify-end gap-2 text-sm text-muted-foreground max-sm:ml-auto max-sm:basis-auto max-sm:flex-col max-sm:items-end max-sm:gap-0 max-sm:leading-4 md:ml-auto md:basis-auto">
        {`${VIEW_LABEL[view]} total`}
        <span data-testid="calendar-range-total" className="text-base font-semibold text-foreground tabular-nums max-sm:leading-5">
          {fmt.duration(total)}
        </span>
      </p>
    </div>
  );
}
