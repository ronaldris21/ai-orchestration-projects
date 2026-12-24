"use client";

import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { parseISO, subMonths } from "date-fns";
import { CalendarDays } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { cn } from "@/lib/utils";

/** What the calendar shows as picked, in civil dates, and what a click there picks. */
export type DateSelection =
  | { mode: "day"; day: string }
  | { mode: "week"; from: string; to: string }
  | { mode: "range"; from: string; to: string };

/** 0 is Sunday. */
type WeekStart = NonNullable<React.ComponentProps<typeof Calendar>["weekStartsOn"]>;

type Props = {
  selection: DateSelection;
  today: string;
  weekStartsOn: WeekStart;
  /** What the field says: the shortcut's name, or the dates. */
  label: React.ReactNode;
  accessibleLabel: string;
  shortcuts: readonly { id: string; name: string }[];
  activeShortcut: string | null;
  onShortcut: (id: string) => void;
  /** A day or week pick gives the clicked day twice; a range pick gives its first and last day. */
  onPick: (from: string, to: string) => void;
  triggerClassName?: string;
};

// react-day-picker works on the browser's Date objects: a civil date is that day's local midnight, whatever the user's zone setting.
const toDay = (civil: string) => parseISO(civil);
const pad = (n: number) => String(n).padStart(2, "0");
const toCivil = (day: Date) => `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;

const DAY_NAME = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" });

/** The app's one date field: shortcuts beside two months, picking a day, a whole week or a free range. */
export function DatePopover({ label, accessibleLabel, shortcuts, activeShortcut, onShortcut, onPick, triggerClassName, ...days }: Props) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);

  return (
    <Popover open={open} onOpenChange={setOpen} modal="trap-focus">
      <PopoverTrigger
        render={<Button variant="outline" size="sm" className={cn("min-w-0 shrink justify-start tabular-nums sm:min-w-44", triggerClassName)} />}
        data-ux="date-trigger"
        aria-label={`Date range: ${accessibleLabel}`}
      >
        <CalendarDays data-icon="inline-start" aria-hidden className="max-[420px]:hidden" />
        {label}
      </PopoverTrigger>
      <PopoverContent
        aria-label="Choose dates"
        // The calendar takes the focus itself (autoFocus): it starts on the date on screen, as in the ARIA date picker pattern.
        initialFocus={false}
        className="w-auto flex-col overflow-y-auto sm:flex-row"
      >
        <ToggleGroup
          aria-label="Shortcuts"
          value={activeShortcut ? [activeShortcut] : []}
          spacing={1}
          className="w-full flex-wrap border-b p-2 sm:w-32 sm:flex-col sm:flex-nowrap sm:items-stretch sm:border-r sm:border-b-0"
        >
          {shortcuts.map((s) => (
            <ToggleGroupItem
              key={s.id}
              value={s.id}
              onClick={() => {
                close();
                onShortcut(s.id);
              }}
              className="justify-start"
            >
              {s.name}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <Days
          {...days}
          onPick={(from, to) => {
            close();
            onPick(from, to);
          }}
        />
        <PopoverPrimitive.Close className="sr-only">Close date picker</PopoverPrimitive.Close>
      </PopoverContent>
    </Popover>
  );
}

type DaysProps = Pick<Props, "selection" | "today" | "weekStartsOn" | "onPick">;

/** The months. Mounted with the popover, so a half-picked range is forgotten when it closes. */
function Days({ selection, today, weekStartsOn, onPick }: DaysProps) {
  const [anchor, setAnchor] = useState<Date | null>(null);
  const shared = {
    autoFocus: true,
    showOutsideDays: false,
    // "March 11", not "March 11th": the name has to hold the number on the button (WCAG 2.5.3).
    labels: { labelDayButton: (day: Date) => DAY_NAME.format(day) },
    numberOfMonths: 2,
    // The month on screen is on the right, with the one before it on the left: a date field mostly looks back.
    defaultMonth: subMonths(toDay(selection.mode === "day" ? selection.day : selection.to), 1),
    startMonth: new Date(2000, 0),
    endMonth: new Date(2100, 11),
    today: toDay(today),
    weekStartsOn,
    className: "self-center [--cell-size:--spacing(8)]",
  } as const;
  const clicked = (day: Date) => onPick(toCivil(day), toCivil(day));
  if (selection.mode === "day") return <Calendar {...shared} mode="single" selected={toDay(selection.day)} onSelect={(_, day) => clicked(day)} />;
  if (selection.mode === "week") {
    return (
      <Calendar
        {...shared}
        mode="range"
        selected={{ from: toDay(selection.from), to: toDay(selection.to) }}
        onSelect={(_, day) => clicked(day)}
        classNames={{ week: "mt-1 flex w-full rounded-md hover:bg-muted" }}
      />
    );
  }

  function pickEnd(day: Date) {
    if (!anchor) return setAnchor(day);
    const [first, last] = anchor <= day ? [anchor, day] : [day, anchor];
    onPick(toCivil(first), toCivil(last));
  }

  return (
    <div className="flex flex-col self-center">
      <Calendar
        {...shared}
        mode="range"
        selected={anchor ? { from: anchor, to: anchor } : { from: toDay(selection.from), to: toDay(selection.to) }}
        onSelect={(_, day) => pickEnd(day)}
      />
      <p aria-live="polite" className="px-3 pb-2 text-xs text-muted-foreground">
        {anchor ? "Now pick the last day." : "Pick the first day, then the last."}
      </p>
    </div>
  );
}
