import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { calendarHref, shiftDate, VIEWS, type CalendarView } from "@/lib/calendar/nav";
import { cn } from "@/lib/utils";

const UNIT: Record<CalendarView, string> = { week: "week", day: "day" };
const VIEW_LABEL: Record<CalendarView, string> = { week: "Week", day: "Day" };

type Props = { view: CalendarView; date: string; range: string };

/** Previous, Next and Today, the range they show, and the Day/Week switch. Every control is a link: the URL is the state. */
export function CalendarToolbar({ view, date, range }: Props) {
  const unit = UNIT[view];
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-testid="calendar-toolbar" data-ux="toolbar">
      <div className="flex items-center gap-1">
        <Link href={calendarHref(view, shiftDate(view, date, -1))} aria-label={`Previous ${unit}`} title={`Previous ${unit}`} className={cn(buttonVariants({ variant: "outline", size: "icon" }))}>
          <ChevronLeft />
        </Link>
        <Link href={calendarHref(view, shiftDate(view, date, 1))} aria-label={`Next ${unit}`} title={`Next ${unit}`} className={cn(buttonVariants({ variant: "outline", size: "icon" }))}>
          <ChevronRight />
        </Link>
        <Link href={calendarHref(view)} className={cn(buttonVariants({ variant: "outline" }))}>
          Today
        </Link>
      </div>
      <p data-testid="calendar-range" aria-live="polite" className="min-w-0 text-base font-semibold tabular-nums">
        {range}
      </p>
      <div role="group" aria-label="View" className="ml-auto flex rounded-md border border-input bg-card p-0.5">
        {VIEWS.map((v) => (
          <Link
            key={v}
            href={calendarHref(v, date)}
            aria-current={v === view ? "page" : undefined}
            className={cn(
              "inline-flex h-7 items-center rounded-sm px-3 text-sm font-medium outline-none transition-colors duration-(--duration-fast) focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
              v === view ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:bg-accent/50 hover:text-foreground",
            )}
          >
            {VIEW_LABEL[v]}
          </Link>
        ))}
      </div>
    </div>
  );
}
