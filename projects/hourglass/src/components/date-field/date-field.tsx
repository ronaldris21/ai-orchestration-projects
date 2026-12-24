"use client";

import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatCivil } from "@/lib/calendar/nav";
import { addMonths, monthTitle, monthWeeks, moveDate } from "@/lib/calendar/picker";
import type { WeekStart } from "@/lib/time";
import { cn } from "@/lib/utils";

// The one date field of the app: presets beside one or two months. The calendar picks a day or a week with it, the
// Summary and Detailed reports a free range, the Weekly report a week.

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

/** `day` and `week` take one click; `range` takes its two ends. */
export type DateFieldMode = "day" | "week" | "range";

export type DatePreset = { label: string; active: boolean; onSelect: () => void };

type Body = {
  today: string;
  weekStartsOn: WeekStart;
  /** The selected days, inclusive. */
  from: string;
  to: string;
  mode: DateFieldMode;
  /** Show `from`'s month first (the default), or `to`'s month last, so a long range opens where it ends. */
  anchor?: "start" | "end";
  presets: DatePreset[];
  /** A day or week was clicked (`from` is that day), or both ends of a range. */
  onPick: (from: string, to: string) => void;
};

type MonthProps = {
  month: string;
  weekStartsOn: WeekStart;
  today: string;
  from: string;
  to: string;
  focused: string;
  focusedRef: React.RefObject<HTMLTableCellElement | null>;
  mode: DateFieldMode;
  onPick: (date: string) => void;
  onMove: (e: React.KeyboardEvent, date: string) => void;
};

/** The selected range is one band: filled at both ends, tinted between. */
function bandClass(day: string, from: string, to: string, wholeWeek: boolean): string {
  if (day < from || day > to) return wholeWeek ? "group-hover:bg-muted" : "hover:bg-muted";
  const first = day === from;
  const last = day === to;
  if (!first && !last) return "bg-accent text-accent-foreground";
  return cn("bg-primary font-semibold text-primary-foreground", first && "rounded-l-md", last && "rounded-r-md");
}

function cellClass({ day, from, to, today, mode }: Pick<MonthProps, "from" | "to" | "today" | "mode"> & { day: string }): string {
  const edge = day === from || day === to;
  return cn(
    "size-8 cursor-pointer text-center text-sm tabular-nums outline-none select-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
    bandClass(day, from, to, mode === "week"),
    day === today && !edge && "font-semibold text-primary underline underline-offset-4",
  );
}

function Day({ day, ...props }: MonthProps & { day: string }) {
  const { month, from, to, focused, focusedRef, onPick, onMove } = props;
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
      aria-selected={day >= from && day <= to}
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
      <table role="grid" aria-labelledby={titleId} aria-multiselectable={props.mode !== "day" || undefined} className="border-collapse">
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

type FocusOptions = { months: number; anchor: "start" | "end"; weekStartsOn: WeekStart; focusedRef: React.RefObject<HTMLTableCellElement | null>; onPick: (date: string) => void };

/** The focused day, the months in view, and the keys that move between them. */
function useDayFocus(first: string, { months, anchor, weekStartsOn, focusedRef, onPick }: FocusOptions) {
  const [focused, setFocused] = useState(first);
  const [page, setPage] = useState(() => (anchor === "end" ? addMonths(first.slice(0, 7), 1 - months) : first.slice(0, 7)));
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

function Presets({ presets }: { presets: DatePreset[] }) {
  return (
    <ul aria-label="Presets" className="flex flex-wrap gap-1 border-b p-2 sm:w-32 sm:flex-col sm:flex-nowrap sm:border-r sm:border-b-0">
      {presets.map((preset) => (
        <li key={preset.label}>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-current={preset.active ? "true" : undefined}
            className={cn("w-full justify-start", preset.active && "bg-accent font-semibold text-accent-foreground")}
            onClick={preset.onSelect}
          >
            {preset.label}
          </Button>
        </li>
      ))}
    </ul>
  );
}

function PickerBody({ focusedRef, ...props }: Body & { focusedRef: React.RefObject<HTMLTableCellElement | null> }) {
  const { today, weekStartsOn, mode, anchor = "start", onPick } = props;
  const months = useMonthCount();
  // The first end of a range being picked; it lives as long as the popover does, so Escape forgets it.
  const [start, setStart] = useState<string | null>(null);
  const pick = (day: string) => {
    if (mode !== "range") return onPick(day, day);
    if (start === null) return setStart(day);
    onPick(start < day ? start : day, start < day ? day : start);
  };
  const { focused, page, move, turn } = useDayFocus(anchor === "end" ? props.to : props.from, { months, anchor, weekStartsOn, focusedRef, onPick: pick });
  const arrow = (by: 1 | -1, className: string) => (
    <Button type="button" variant="ghost" size="icon-sm" aria-label={by < 0 ? "Previous month" : "Next month"} className={cn("absolute top-2", className)} onClick={() => turn(by)}>
      {by < 0 ? <ChevronLeft /> : <ChevronRight />}
    </Button>
  );
  return (
    <div className="flex flex-col overflow-y-auto sm:flex-row">
      <Presets presets={props.presets} />
      <div className="flex flex-col">
        <div className="relative flex justify-center gap-4 p-2">
          {arrow(-1, "left-2")}
          {Array.from({ length: months }, (_, i) => addMonths(page, i)).map((month) => (
            <Month
              key={month}
              month={month}
              weekStartsOn={weekStartsOn}
              today={today}
              from={start ?? props.from}
              to={start ?? props.to}
              focused={focused}
              focusedRef={focusedRef}
              mode={mode}
              onPick={pick}
              onMove={move}
            />
          ))}
          {arrow(1, "right-2")}
        </div>
        {mode === "range" && (
          <p role="status" className="border-t px-3 py-2 text-xs text-muted-foreground">
            {start === null ? "Pick the first day, then the last." : `From ${formatCivil(start, "MMM d, yyyy")}. Now pick the last day.`}
          </p>
        )}
      </div>
    </div>
  );
}

type Props = Body & {
  /** What the field says. */
  label: string;
  /** The field's accessible name; it holds the label. */
  name: string;
  labelTestId: string;
  className?: string;
  /** Which edge of the field the popover lines up with. */
  align?: "start" | "end";
};

/** The field and its popover. Picking a preset, a day or a whole range closes it. */
export function DateField({ label, name, labelTestId, className, align = "start", ...body }: Props) {
  const [open, setOpen] = useState(false);
  const focusedRef = useRef<HTMLTableCellElement>(null);
  const closing = <A extends unknown[]>(run: (...args: A) => void) => (...args: A) => {
    setOpen(false);
    run(...args);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger data-ux="date-trigger" aria-label={name} className={cn(buttonVariants({ variant: "outline" }), "justify-start gap-2 tabular-nums", className)}>
        <CalendarDays aria-hidden />
        <span data-testid={labelTestId} className="truncate">
          {label}
        </span>
      </PopoverTrigger>
      <PopoverContent align={align} className="w-auto max-w-[calc(100vw-1rem)]" aria-label="Select dates" initialFocus={focusedRef}>
        <PickerBody
          {...body}
          presets={body.presets.map((p) => ({ ...p, onSelect: closing(p.onSelect) }))}
          onPick={closing(body.onPick)}
          focusedRef={focusedRef}
        />
      </PopoverContent>
    </Popover>
  );
}
