import { ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { shiftDate, VIEWS, type CalendarView } from "@/lib/calendar/nav";
import { useFormat } from "@/lib/format/provider";
import type { WeekStart } from "@/lib/time";
import { cn } from "@/lib/utils";
import { CalendarSettings } from "./calendar-settings";
import { DatePicker } from "./date-picker";

const VIEW_LABEL: Record<CalendarView, string> = { week: "Week", day: "Day" };

type Props = {
  view: CalendarView;
  date: string;
  today: string;
  weekStartsOn: WeekStart;
  /** Seconds tracked in the shown range. */
  total: number;
  onGo: (view: CalendarView, date?: string) => void;
};

function ViewSwitch({ view, date, onGo }: Pick<Props, "view" | "date" | "onGo">) {
  return (
    <div role="group" aria-label="View" className="flex h-9 gap-1 rounded-md border border-input bg-card p-1">
      {VIEWS.map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={v === view}
          onClick={() => v !== view && onGo(v, date)}
          className={cn(
            "inline-flex min-w-16 items-center justify-center rounded-sm px-3 text-sm font-medium outline-none transition-colors duration-(--duration-fast) focus-visible:ring-2 focus-visible:ring-ring",
            v === view ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
          )}
        >
          {VIEW_LABEL[v]}
        </button>
      ))}
    </div>
  );
}

/** One row: the view switch and the range's total; then settings, the date field and previous and next. */
export function CalendarToolbar({ view, date, today, weekStartsOn, total, onGo }: Props) {
  const fmt = useFormat();
  const step = (by: 1 | -1) => {
    const label = `${by < 0 ? "Previous" : "Next"} ${view}`;
    return (
      <Button type="button" variant="outline" className="size-9 gap-0 px-0" aria-label={label} title={label} onClick={() => onGo(view, shiftDate(view, date, by))}>
        {by < 0 ? <ChevronLeft /> : <ChevronRight />}
      </Button>
    );
  };
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2" data-testid="calendar-toolbar" data-ux="toolbar">
      <h1 className="sr-only">Calendar</h1>
      <ViewSwitch view={view} date={date} onGo={onGo} />
      <p className="text-sm text-muted-foreground">
        {view === "week" ? "Week total" : "Day total"}{" "}
        <span data-testid="calendar-range-total" className="ml-1 text-base font-semibold text-foreground tabular-nums">
          {fmt.duration(total)}
        </span>
      </p>
      <div className="ml-auto flex items-center gap-2 max-sm:w-full">
        <CalendarSettings />
        <DatePicker view={view} date={date} today={today} weekStartsOn={weekStartsOn} onSelect={onGo} />
        {step(-1)}
        {step(1)}
      </div>
    </div>
  );
}
