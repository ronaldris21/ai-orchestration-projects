"use client";

import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatCivil, visibleDates, type CalendarView } from "@/lib/calendar/nav";
import { activePreset, addMonths, fieldLabel, monthTitle, monthWeeks, moveDate, presets } from "@/lib/calendar/picker";
import type { WeekStart } from "@/lib/time";
import { cn } from "@/lib/utils";

const NARROW = "(max-width: 639px)";

function watchNarrow(listener: () => void) {
  const media = window.matchMedia(NARROW);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}

/** One month on a narrow screen, two side by side otherwise. */
const useMonthCount = () =>
  useSyncExternalStore(
    watchNarrow,
    () => (window.matchMedia(NARROW).matches ? 1 : 2),
    () => 2,
  );

type Selection = { view: CalendarView; date: string; today: string; weekStartsOn: WeekStart };
type Props = Selection & {
  /** A day or preset was picked; no date means "now", which keeps the URL right after midnight. */
  onSelect: (view: CalendarView, date?: string) => void;
};

type MonthProps = {
  month: string;
  weekStartsOn: WeekStart;
  today: string;
  range: string[];
  focused: string;
  focusedRef: React.RefObject<HTMLTableCellElement | null>;
  /** The week view picks whole weeks, so hovering shows the week. */
  wholeWeek: boolean;
  onPick: (date: string) => void;
  onMove: (e: React.KeyboardEvent, date: string) => void;
};

/** The selected range is one band: filled at both ends, tinted between. */
function bandClass(day: string, range: string[], wholeWeek: boolean): string {
  if (!range.includes(day)) return wholeWeek ? "group-hover:bg-muted" : "hover:bg-muted";
  const first = day === range[0];
  const last = day === range.at(-1);
  if (!first && !last) return "bg-accent text-accent-foreground";
  return cn("bg-primary font-semibold text-primary-foreground", first && "rounded-l-md", last && "rounded-r-md");
}

function cellClass({ day, range, today, wholeWeek }: Pick<MonthProps, "range" | "today" | "wholeWeek"> & { day: string }): string {
  const edge = day === range[0] || day === range.at(-1);
  return cn(
    "size-8 cursor-pointer text-center text-sm tabular-nums outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
    bandClass(day, range, wholeWeek),
    day === today && !edge && "font-semibold text-primary underline underline-offset-4",
  );
}

function Day({ day, ...props }: MonthProps & { day: string }) {
  const { month, range, focused, focusedRef, onPick, onMove } = props;
  if (day.slice(0, 7) !== month) {
    // The neighbouring month owns this date; here it is only context, clickable with a mouse.
    return (
      <td aria-hidden className="size-8 cursor-pointer text-center text-sm text-muted-foreground tabular-nums hover:bg-muted" onClick={() => onPick(day)}>
        {Number(day.slice(8))}
      </td>
    );
  }
  return (
    <td
      ref={day === focused ? focusedRef : undefined}
      role="gridcell"
      tabIndex={day === focused ? 0 : -1}
      aria-selected={range.includes(day)}
      aria-current={day === props.today ? "date" : undefined}
      aria-label={formatCivil(day, "EEEE, MMMM d, yyyy")}
      className={cellClass({ ...props, day })}
      onClick={() => onPick(day)}
      onKeyDown={(e) => onMove(e, day)}
    >
      {Number(day.slice(8))}
    </td>
  );
}

function Month(props: MonthProps) {
  const titleId = useId();
  const weeks = monthWeeks(props.month, props.weekStartsOn);
  return (
    <div className="flex flex-col gap-1">
      <p id={titleId} className="flex h-7 items-center justify-center text-sm font-semibold">
        {monthTitle(props.month)}
      </p>
      <table role="grid" aria-labelledby={titleId} aria-multiselectable={props.wholeWeek || undefined} className="border-collapse">
        <thead>
          <tr>
            {weeks[0]!.map((day) => (
              <th key={day} scope="col" abbr={formatCivil(day, "EEEE")} className="size-8 text-xs font-medium text-muted-foreground">
                {formatCivil(day, "EEEEEE")}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr key={week[0]} className="group">
              {week.map((day) => (
                <Day key={day} day={day} {...props} />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

type FocusOptions = { months: number; weekStartsOn: WeekStart; focusedRef: React.RefObject<HTMLTableCellElement | null>; onPick: (date: string) => void };

/** The focused day, the months in view, and the keys that move between them. */
function useDayFocus(first: string, { months, weekStartsOn, focusedRef, onPick }: FocusOptions) {
  const [focused, setFocused] = useState(first);
  const [page, setPage] = useState(first.slice(0, 7));
  const byKey = useRef(false);
  useEffect(() => {
    if (byKey.current) focusedRef.current?.focus();
    byKey.current = false;
  }, [focused, focusedRef]);

  const move = (e: React.KeyboardEvent, date: string) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      return onPick(date);
    }
    const next = moveDate(date, e.key, weekStartsOn);
    if (!next) return;
    e.preventDefault();
    byKey.current = true;
    const month = next.slice(0, 7);
    if (month < page) setPage(month);
    else if (month > addMonths(page, months - 1)) setPage(addMonths(month, 1 - months));
    setFocused(next);
  };
  const turn = (by: number) => {
    const to = addMonths(page, by);
    setPage(to);
    setFocused(`${to}-01`);
  };
  return { focused, page, move, turn };
}

function Presets({ view, date, today, weekStartsOn, onSelect }: Props) {
  const active = activePreset({ view, date, today, weekStartsOn })?.label;
  return (
    <ul aria-label="Presets" className="flex flex-wrap gap-1 border-b p-2 sm:w-32 sm:flex-col sm:flex-nowrap sm:border-r sm:border-b-0">
      {presets(today).map((preset) => (
        <li key={preset.label}>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-current={preset.label === active ? "true" : undefined}
            className={cn("w-full justify-start", preset.label === active && "bg-accent font-semibold text-accent-foreground")}
            onClick={() => onSelect(preset.view, preset.current ? undefined : preset.date)}
          >
            {preset.label}
          </Button>
        </li>
      ))}
    </ul>
  );
}

function PickerBody({ focusedRef, ...props }: Props & { focusedRef: React.RefObject<HTMLTableCellElement | null> }) {
  const { view, date, today, weekStartsOn, onSelect } = props;
  const months = useMonthCount();
  const range = visibleDates(view, date, weekStartsOn);
  const pick = (day: string) => onSelect(view, day);
  const { focused, page, move, turn } = useDayFocus(date, { months, weekStartsOn, focusedRef, onPick: pick });
  const arrow = (by: 1 | -1, className: string) => (
    <Button type="button" variant="ghost" size="icon-sm" aria-label={by < 0 ? "Previous month" : "Next month"} className={cn("absolute top-2", className)} onClick={() => turn(by)}>
      {by < 0 ? <ChevronLeft /> : <ChevronRight />}
    </Button>
  );
  return (
    <div className="flex flex-col overflow-y-auto sm:flex-row">
      <Presets {...props} />
      <div className="relative flex justify-center gap-4 p-2">
        {arrow(-1, "left-2")}
        {Array.from({ length: months }, (_, i) => addMonths(page, i)).map((month) => (
          <Month
            key={month}
            month={month}
            weekStartsOn={weekStartsOn}
            today={today}
            range={range}
            focused={focused}
            focusedRef={focusedRef}
            wholeWeek={view === "week"}
            onPick={pick}
            onMove={move}
          />
        ))}
        {arrow(1, "right-2")}
      </div>
    </div>
  );
}

/** The date field and its popover: presets beside two months. In the week view a day picks its whole week. */
export function DatePicker(props: Props) {
  const [open, setOpen] = useState(false);
  const focusedRef = useRef<HTMLTableCellElement>(null);
  const label = fieldLabel(props);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger data-ux="date-trigger" aria-label={`Select dates: ${label}`} className={cn(buttonVariants({ variant: "outline" }), "w-56 justify-start gap-2 tabular-nums max-sm:w-auto max-sm:min-w-0 max-sm:flex-1")}>
        <CalendarDays aria-hidden />
        <span data-testid="calendar-range" className="truncate">
          {label}
        </span>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-auto max-w-[calc(100vw-1rem)]" aria-label="Select dates" initialFocus={focusedRef}>
        <PickerBody
          {...props}
          focusedRef={focusedRef}
          onSelect={(view, date) => {
            setOpen(false);
            props.onSelect(view, date);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
