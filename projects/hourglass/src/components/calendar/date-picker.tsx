"use client";

import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { rangeLabel, type CalendarView } from "@/lib/calendar/nav";
import { addMonth, fieldLabel, monthOf, moveDate, presetFor, presetTarget, PRESETS, type PresetId } from "@/lib/calendar/picker";
import { startOfWeekDate, type WeekStart } from "@/lib/time";
import { cn } from "@/lib/utils";
import { MonthGrid } from "./month-grid";

const MONTH_NAME = new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const monthName = (month: string) => MONTH_NAME.format(new Date(`${month}-01T12:00:00Z`));

type Props = { view: CalendarView; date: string; today: string; weekStartsOn: WeekStart; onGo: (view: CalendarView, date?: string) => void };

/** The field's words on a phone, without weekday or year: "Dec 22", "Dec 28 – Jan 3". */
export const compact = (label: string) => label.replace(/^\w{3}, /, "").replace(/, \d{4}/g, "");

export function Presets<T extends string>({ presets, active, onPick }: { presets: readonly { id: T; label: string }[]; active: T | null; onPick: (id: T) => void }) {
  return (
    <div className="flex flex-wrap gap-1 border-b p-2 sm:w-32 sm:flex-col sm:flex-nowrap sm:border-r sm:border-b-0">
      {presets.map((p) => (
        <Button key={p.id} type="button" variant="ghost" size="sm" aria-pressed={p.id === active} className={cn("sm:justify-start", p.id === active && "bg-accent font-semibold text-accent-foreground")} onClick={() => onPick(p.id)}>
          {p.label}
        </Button>
      ))}
    </div>
  );
}

/** A month's title with the arrow that pages the pair. The arrow sits on the outer side of each month. */
function MonthTitle({ month, previous, next, onPage }: { month: string; previous?: boolean; next?: string; onPage: (by: number) => void }) {
  return (
    <div className="flex h-8 items-center justify-between">
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Previous month" className={cn(!previous && "sm:invisible")} onClick={() => onPage(-1)}>
        <ChevronLeft />
      </Button>
      <span className="text-sm font-semibold" aria-hidden>
        {monthName(month)}
      </span>
      <Button type="button" variant="ghost" size="icon-sm" aria-label="Next month" className={next} onClick={() => onPage(1)}>
        <ChevronRight />
      </Button>
    </div>
  );
}

type MonthsProps = {
  /** The day the grids open on: its month is the right-hand one. */
  date: string;
  today: string;
  weekStartsOn: WeekStart;
  isSelected: (date: string) => boolean;
  wholeWeek: boolean;
  onPick: (date: string) => void;
  initial: React.RefObject<HTMLDivElement | null>;
};

/** Two months side by side (one on a phone), the earlier one first. Arrow keys move by day and week and page the months. */
export function Months({ date, today, weekStartsOn, isSelected, wholeWeek, onPick, initial }: MonthsProps) {
  const [focus, setFocus] = useState(date);
  const [month, setMonth] = useState(monthOf(date));
  const page = (by: number) => {
    const next = addMonth(month, by);
    setMonth(next);
    setFocus(`${next}-01`);
  };
  const onKey = (e: React.KeyboardEvent, from: string) => {
    const to = moveDate(from, e.key, weekStartsOn);
    if (!to) return;
    e.preventDefault();
    setFocus(to);
    // Page only when the target is outside the months on screen: a phone shows one, a wider window the one before too.
    const lead = window.matchMedia("(min-width: 40rem)").matches ? 1 : 0;
    if (monthOf(to) > month) setMonth(monthOf(to));
    if (monthOf(to) < addMonth(month, -lead)) setMonth(addMonth(monthOf(to), lead));
    requestAnimationFrame(() => initial.current?.querySelector<HTMLButtonElement>(`[data-date="${to}"]`)?.focus());
  };
  const grid = { weekStartsOn, today, focus, isSelected, wholeWeek, onPick, onKey };

  return (
    <div ref={initial} className="flex justify-center gap-4 p-2">
      <div className="hidden flex-col gap-1 sm:flex">
        <MonthTitle month={addMonth(month, -1)} previous next="invisible" onPage={page} />
        <MonthGrid month={addMonth(month, -1)} {...grid} />
      </div>
      <div className="flex flex-col gap-1">
        <MonthTitle month={month} onPage={page} />
        <MonthGrid month={month} {...grid} />
      </div>
    </div>
  );
}

/** The date field's look: the same on the calendar and on the reports. */
export const DATE_TRIGGER =
  "inline-flex h-9 min-w-0 flex-1 items-center justify-center gap-2 rounded-md border border-input bg-card px-2 text-sm font-semibold tabular-nums outline-none transition-colors duration-(--duration-fast) hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background aria-expanded:bg-accent sm:flex-none sm:px-3";

type DatePopoverProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** The trigger's accessible name. */
  label: string;
  /** What the trigger shows. */
  children: React.ReactNode;
  /** The popup's contents: presets and months. */
  content: React.ReactNode;
  grids: React.RefObject<HTMLDivElement | null>;
  data?: Record<`data-${string}`, string | undefined>;
};

/** The date field and its popup, shared by every date control: focus starts on the selected day. */
export function DatePopover({ open, onOpenChange, label, children, content, grids, data }: DatePopoverProps) {
  return (
    <Popover open={open} onOpenChange={onOpenChange} modal="trap-focus">
      <PopoverTrigger data-ux="date-trigger" {...data} aria-label={label} className={DATE_TRIGGER}>
        <CalendarDays className="hidden size-4 shrink-0 text-muted-foreground sm:block" aria-hidden />
        {children}
      </PopoverTrigger>
      <PopoverContent
        align="end"
        aria-label="Select dates"
        className="w-auto max-w-[calc(100vw-1rem)] overflow-y-auto sm:flex-row"
        initialFocus={() => grids.current?.querySelector<HTMLElement>('button[data-date][tabindex="0"]:not(.hidden *)') ?? true}
      >
        {content}
      </PopoverContent>
    </Popover>
  );
}

/** The calendar's date field: it reads the preset's name or the range, and opens presets and two months (CLK-238). */
export function DatePicker({ view, date, today, weekStartsOn, onGo }: Props) {
  const [open, setOpen] = useState(false);
  const grids = useRef<HTMLDivElement>(null);
  const label = fieldLabel(view, date, { today, weekStartsOn });
  const preset = presetFor(view, date, { today, weekStartsOn });
  const range = rangeLabel(view, date, weekStartsOn);
  const full = preset ? label : range;
  const week = startOfWeekDate(date, weekStartsOn);
  const isSelected = (d: string) => (view === "day" ? d === date : startOfWeekDate(d, weekStartsOn) === week);
  const go = (to: CalendarView, at?: string) => {
    setOpen(false);
    onGo(to, at);
  };
  const pickPreset = (id: PresetId) => {
    const target = presetTarget(id, { today, weekStartsOn });
    go(target.view, target.date);
  };

  return (
    <DatePopover
      open={open}
      onOpenChange={setOpen}
      label={`${preset ? `${full}, ${range}` : full}, select dates`}
      grids={grids}
      content={
        <>
          <Presets presets={PRESETS} active={preset} onPick={pickPreset} />
          <Months date={date} today={today} weekStartsOn={weekStartsOn} isSelected={isSelected} wholeWeek={view === "week"} initial={grids} onPick={(d) => go(view, d)} />
        </>
      }
    >
      <span data-testid="calendar-range" aria-live="polite" className="hidden truncate sm:inline">
        {full}
      </span>
      <span className="truncate sm:hidden">{compact(full)}</span>
      {/* A preset's name alone gives no month anywhere on the page. */}
      {preset && " "}
      {preset && <span className="hidden font-normal whitespace-nowrap text-muted-foreground xl:inline">{range}</span>}
    </DatePopover>
  );
}
