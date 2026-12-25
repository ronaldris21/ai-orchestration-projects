import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { addDays, startOfWeekDate, type WeekStart } from "@/lib/time";
import { civilLabel as format, monthStart, monthWeeks } from "@/lib/time/months";
import { cn } from "@/lib/utils";

/** The day `months` months from `date`, held to the end of a shorter month. */
function sameDayIn(date: string, months: number): string {
  const first = monthStart(date, months);
  const last = addDays(monthStart(date, months + 1), -1);
  const day = addDays(first, Number(date.slice(8)) - 1);
  return day > last ? last : day;
}

/** Where a key moves the focus from `date`, or null for a key the grid leaves alone. */
function move(key: string, date: string, weekStartsOn: WeekStart): string | null {
  if (key === "ArrowLeft") return addDays(date, -1);
  if (key === "ArrowRight") return addDays(date, 1);
  if (key === "ArrowUp") return addDays(date, -7);
  if (key === "ArrowDown") return addDays(date, 7);
  if (key === "Home") return startOfWeekDate(date, weekStartsOn);
  if (key === "End") return addDays(startOfWeekDate(date, weekStartsOn), 6);
  if (key === "PageUp") return sameDayIn(date, -1);
  if (key === "PageDown") return sameDayIn(date, 1);
  return null;
}

function focusDay(grid: HTMLElement | null, date: string): void {
  grid?.querySelector<HTMLButtonElement>(`[data-date="${date}"]`)?.focus();
}

type DayProps = { date: string; selected: boolean; today: boolean; focusable: boolean; wholeWeek: boolean; buttonRef?: React.Ref<HTMLButtonElement>; onPick: (date: string) => void };

function Day({ date, selected, today, focusable, wholeWeek, buttonRef, onPick }: DayProps) {
  return (
    <td role="gridcell" aria-selected={selected} className="p-0">
      <button
        ref={buttonRef}
        type="button"
        data-date={date}
        tabIndex={focusable ? 0 : -1}
        aria-label={format(date, "EEEE, MMMM d, yyyy")}
        aria-current={today ? "date" : undefined}
        onClick={() => onPick(date)}
        className={cn(
          "flex size-8 items-center justify-center text-sm tabular-nums outline-none focus-visible:relative focus-visible:rounded-md focus-visible:ring-2 focus-visible:ring-ring",
          !wholeWeek && "rounded-md",
          selected ? "bg-primary text-primary-foreground focus-visible:ring-primary-foreground focus-visible:ring-inset" : "hover:bg-accent hover:text-accent-foreground",
          today && "font-semibold underline decoration-2 underline-offset-4",
        )}
      >
        {Number(date.slice(8))}
      </button>
    </td>
  );
}

export type MonthsProps = {
  /** Whether a date is one of those shown. */
  isSelected: (date: string) => boolean;
  anchor: string;
  today: string;
  weekStartsOn: WeekStart;
  /** Week view: a week highlights and is picked as a whole. */
  wholeWeek: boolean;
  selectedRef: React.Ref<HTMLButtonElement>;
  onPick: (date: string) => void;
};

/**
 * The month before and the month of the shown range, side by side. On a phone they stack with the month in use first,
 * which then carries the only pair of arrows.
 */
export function Months({ isSelected, anchor, today, weekStartsOn, wholeWeek, selectedRef, onPick }: MonthsProps) {
  const [focused, setFocused] = useState(anchor);
  const [last, setLast] = useState(() => monthStart(anchor));
  const root = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const months = [monthStart(last, -1), last];

  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    focusDay(root.current, focused);
  }, [focused, last]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const next = e.target instanceof HTMLElement && e.target.dataset.date ? move(e.key, e.target.dataset.date, weekStartsOn) : null;
    if (!next) return;
    e.preventDefault();
    // A key that lands on the day already held changes no state, so there is no render to move the focus after.
    if (next === focused && months.includes(monthStart(next))) return focusDay(root.current, next);
    moved.current = true;
    setFocused(next);
    const month = monthStart(next);
    if (month < months[0]!) setLast(monthStart(month, 1));
    if (month > last) setLast(month);
  };
  const shift = (by: number) => {
    setLast(monthStart(last, by));
    setFocused(sameDayIn(focused, by));
  };
  // The one day the Tab key lands on: the focused day, or the first of the right-hand month after paging away from it.
  const tabbable = months.includes(monthStart(focused)) ? focused : last;
  const inUse = monthStart(tabbable);

  return (
    <div ref={root} onKeyDown={onKeyDown} className="flex flex-col gap-4 p-3 md:flex-row">
      {months.map((month, i) => (
        // Keyed by its place, not its month: paging must leave the arrow just pressed where it is, with the focus.
        <div key={i} className={cn("flex flex-col gap-1", month === inUse && "max-md:order-first")}>
          <div className="flex h-8 items-center justify-between">
            <Button type="button" variant="ghost" size="icon" aria-label="Show earlier month" onClick={() => shift(-1)} className={cn(i === 1 && "md:invisible", month !== inUse && "max-md:invisible")}>
              <ChevronLeft />
            </Button>
            <span className="text-sm font-semibold">{format(month, "MMMM yyyy")}</span>
            <Button type="button" variant="ghost" size="icon" aria-label="Show later month" onClick={() => shift(1)} className={cn(i === 0 && "md:invisible", month !== inUse && "max-md:invisible")}>
              <ChevronRight />
            </Button>
          </div>
          <table role="grid" aria-label={format(month, "MMMM yyyy")} className="border-separate border-spacing-x-0 border-spacing-y-1 self-center">
            <thead>
              <tr>
                {Array.from({ length: 7 }, (_, d) => addDays(startOfWeekDate(month, weekStartsOn), d)).map((d) => (
                  <th key={d} scope="col" abbr={format(d, "EEEE")} className="size-8 text-xs font-medium text-muted-foreground">
                    {format(d, "EEEEEE")}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {monthWeeks(month, weekStartsOn).map((week) => (
                <tr key={week.find(Boolean)} className={cn(wholeWeek && "hover:bg-accent [&>td:first-child>button]:rounded-l-md [&>td:last-child>button]:rounded-r-md")}>
                  {week.map((day, d) =>
                    day ? (
                      <Day
                        key={day}
                        date={day}
                        selected={isSelected(day)}
                        today={day === today}
                        focusable={day === tabbable}
                        wholeWeek={wholeWeek}
                        buttonRef={day === anchor ? selectedRef : undefined}
                        onPick={onPick}
                      />
                    ) : (
                      <td key={d} />
                    ),
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </div>
  );
}
