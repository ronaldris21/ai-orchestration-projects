"use client";

import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { monthWeeks, moveDate, shiftMonth } from "@/lib/calendar/range";
import { addDays, type WeekStart } from "@/lib/time";
import { cn } from "@/lib/utils";

export type DatePreset = { label: string; current: boolean; pick: () => void };

type Props = {
  /** The range in words, as the field shows it and reads it out. */
  label: string;
  /** The month the grid opens on. */
  anchor: string;
  today: string;
  weekStartsOn: WeekStart;
  selected: (day: string) => boolean;
  /** A day stands for its whole week, so the grid highlights weeks. */
  weekly: boolean;
  presets: DatePreset[];
  /** A day was chosen. Returns true when that completes the choice. */
  onDay: (day: string) => boolean;
  /** What to do next, while a choice is half made. */
  hint?: string;
  onClose?: () => void;
  textTestId: string;
  className?: string;
};

/** The one date field of the app and its dialog: presets and two months. The calendar and the reports each feed it. */
export function DatePicker({ label, textTestId, className, onClose, presets, onDay, hint, ...grid }: Props) {
  const [open, setOpen] = useState(false);
  const focused = useRef<HTMLButtonElement>(null);
  const change = (next: boolean) => {
    setOpen(next);
    if (!next) onClose?.();
  };
  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger data-ux="date-trigger" aria-label={`Date range: ${label}`} render={<Button variant="outline" className={cn("justify-start gap-2", className)} />}>
        <CalendarDays aria-hidden className="max-[400px]:hidden" />
        <span data-testid={textTestId} aria-live="polite" className="min-w-0 flex-1 truncate text-left tabular-nums">
          <RangeText label={label} />
        </span>
        <ChevronDown aria-hidden className="text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="Select dates" initialFocus={focused} className="w-auto max-w-[calc(100vw-1rem)] overflow-y-auto duration-(--duration-base)">
        <div className="flex flex-col sm:flex-row">
          <Presets presets={presets} onPicked={() => change(false)} />
          <div className="flex flex-col">
            <Grid
              {...grid}
              focused={focused}
              onDay={(day) => {
                if (onDay(day)) change(false);
              }}
            />
            {hint && (
              <p role="status" className="border-t px-3 py-2 text-xs text-muted-foreground">
                {hint}
              </p>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** The year gives way first on a phone; it is still read out and part of the text. */
function RangeText({ label }: { label: string }) {
  // With two years in it, both stay: they are what tells the ends apart.
  const years = label.match(/\d{4}/g)?.length;
  const [, range = label, year = ""] = (years === 1 && /^(.*?)(, \d{4})?$/.exec(label)) || [];
  return (
    <>
      {range}
      <span className="max-[400px]:sr-only">{year}</span>
    </>
  );
}

function Presets({ presets, onPicked }: { presets: DatePreset[]; onPicked: () => void }) {
  return (
    <div role="group" aria-label="Presets" className="flex max-w-72 flex-wrap gap-1 border-b p-2 sm:w-32 sm:flex-col sm:border-r sm:border-b-0">
      {presets.map((p) => (
        <Button
          key={p.label}
          variant="ghost"
          size="sm"
          aria-pressed={p.current}
          onClick={() => {
            onPicked();
            p.pick();
          }}
          className="justify-start aria-pressed:bg-accent aria-pressed:font-semibold aria-pressed:text-accent-foreground"
        >
          {p.label}
        </Button>
      ))}
    </div>
  );
}

type GridProps = Pick<Props, "anchor" | "today" | "weekStartsOn" | "selected" | "weekly"> & { focused: React.RefObject<HTMLButtonElement | null>; onDay: (day: string) => void };

function Grid({ anchor, today, weekStartsOn, selected, weekly, onDay, focused }: GridProps) {
  const { months, tabbable, turn, onKeyDown } = useMonthGrid(anchor, weekStartsOn, focused);
  return (
    <div className="flex justify-center gap-4 p-3" onKeyDown={onKeyDown}>
      {months.map((month, i) => (
        <Month
          // By position, so the arrow that was pressed stays in place and keeps the focus.
          key={i}
          month={month}
          weekly={weekly}
          weekStartsOn={weekStartsOn}
          selected={selected}
          today={today}
          tabbable={tabbable}
          focused={focused}
          onPick={onDay}
          onBack={i === 0 ? () => turn(-1) : undefined}
          onForward={i === months.length - 1 ? () => turn(1) : undefined}
        />
      ))}
    </div>
  );
}

/**
 * Which months are on screen and which day takes Tab. The right-hand month is the chosen date's, because logged time is in
 * the past; the arrow keys move the day and turn the months with it.
 */
function useMonthGrid(date: string, weekStartsOn: WeekStart, focused: React.RefObject<HTMLButtonElement | null>) {
  const [twoUp] = useState(() => window.matchMedia("(min-width: 640px)").matches);
  const [day, setDay] = useState(date);
  const [right, setRight] = useState(date.slice(0, 7));
  const moved = useRef(false);
  const months = twoUp ? [shiftMonth(right, -1), right] : [right];
  const tabbable = months.includes(day.slice(0, 7)) ? day : `${right}-01`;

  useEffect(() => {
    if (moved.current) focused.current?.focus();
    moved.current = false;
  }, [day, focused]);

  const onKeyDown = (e: React.KeyboardEvent) => {
    const next = e.target instanceof HTMLElement && e.target.dataset.day ? moveDate(e.target.dataset.day, e.key, weekStartsOn) : null;
    if (!next) return;
    e.preventDefault();
    moved.current = true;
    setDay(next);
    const month = next.slice(0, 7);
    if (months.includes(month)) return;
    setRight(month < months[0]! && twoUp ? shiftMonth(month, 1) : month);
  };

  return { months, tabbable, turn: (by: number) => setRight(shiftMonth(right, by)), onKeyDown };
}

const MONTH = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const SHORT = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });
const noon = (date: string) => new Date(`${date}T12:00:00Z`);
const LONG_DAY = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
/** 2026-03-01 is a Sunday: the weekday names, counted from the week's start. */
const weekdayNames = (weekStartsOn: WeekStart) => Array.from({ length: 7 }, (_, i) => SHORT.format(noon(addDays("2026-03-01", i + weekStartsOn))));

type MonthProps = {
  month: string;
  weekly: boolean;
  weekStartsOn: WeekStart;
  selected: (day: string) => boolean;
  today: string;
  tabbable: string;
  focused: React.RefObject<HTMLButtonElement | null>;
  onPick: (date: string) => void;
  onBack?: () => void;
  onForward?: () => void;
};

function Month({ month, weekly, weekStartsOn, onBack, onForward, ...cells }: MonthProps) {
  const id = useId();
  return (
    <div className="flex w-56 flex-col gap-1">
      <div className="flex h-8 items-center justify-between">
        <Turn label="Previous month" onClick={onBack}>
          <ChevronLeft />
        </Turn>
        <p id={id} aria-live="polite" className="text-sm font-semibold">
          {MONTH.format(noon(`${month}-01`))}
        </p>
        <Turn label="Next month" onClick={onForward}>
          <ChevronRight />
        </Turn>
      </div>
      <table role="grid" aria-labelledby={id} className="border-collapse text-center">
        <thead>
          <tr>
            {weekdayNames(weekStartsOn).map((name) => (
              <th key={name} scope="col" className="h-6 text-xs font-medium text-muted-foreground">
                {name.slice(0, 2)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {monthWeeks(month, weekStartsOn).map((week) => (
            <tr key={week.find(Boolean)} className={cn(weekly && "group/week")}>
              {week.map((day, i) => (day ? <Day key={day} day={day} weekly={weekly} {...cells} /> : <td key={i} />))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** A month arrow, or an empty box that keeps the title centered. */
function Turn({ label, onClick, children }: { label: string; onClick?: () => void; children: React.ReactNode }) {
  if (!onClick) return <span className="size-8" />;
  return (
    <Button variant="ghost" size="icon" aria-label={label} onClick={onClick}>
      {children}
    </Button>
  );
}

type DayProps = Pick<MonthProps, "weekly" | "selected" | "today" | "tabbable" | "focused" | "onPick"> & { day: string };

function Day({ day, weekly, selected, today, tabbable, focused, onPick }: DayProps) {
  const chosen = selected(day);
  return (
    <td role="gridcell" aria-selected={chosen} className={cn("p-0 py-px", weekly && "first:*:rounded-l-md last:*:rounded-r-md")}>
      <button
        type="button"
        ref={day === tabbable ? focused : undefined}
        tabIndex={day === tabbable ? 0 : -1}
        data-day={day}
        aria-label={LONG_DAY.format(noon(day))}
        aria-current={day === today ? "date" : undefined}
        onClick={() => onPick(day)}
        className={cn(
          "size-8 cursor-pointer text-sm tabular-nums outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          weekly ? "group-hover/week:bg-accent" : "rounded-md",
          chosen && (weekly ? "bg-accent text-accent-foreground" : "bg-primary text-primary-foreground hover:bg-primary-hover"),
          day === today && "font-bold underline decoration-2 underline-offset-4",
        )}
      >
        {Number(day.slice(8))}
      </button>
    </td>
  );
}
