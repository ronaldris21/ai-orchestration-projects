"use client";

import { CalendarDays, ChevronDown } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { Months, type MonthsProps } from "./months";
import { TypedDates, type TypedDatesProps } from "./typed-dates";

type Props = {
  /** The trigger's accessible name. */
  label: string;
  /** What the trigger shows. */
  children: React.ReactNode;
  className?: string;
  /** Keep the icon and the chevron below 640px, where the field has a line to itself. */
  iconsOnPhone?: boolean;
  /** Extra attributes on the trigger, such as the dates it holds. */
  triggerData?: Record<`data-${string}`, string | undefined>;
  presets: { name: string; pressed: boolean; onPick: () => void }[];
  months: Omit<MonthsProps, "selectedRef" | "onPick">;
  /** A day picked in a month. Answers whether the picker is done with. */
  onPickDay: (date: string) => boolean;
  /** The same choice typed. */
  typed: TypedDatesProps;
  /** A line under the months, for a picker that takes more than one click. */
  hint?: string;
  onClose?: () => void;
};

/** The one date control: a field that names the dates and opens presets, typed dates and two months. */
export function DateField({ label, children, className, iconsOnPhone, triggerData, presets, months, onPickDay, typed, hint, onClose }: Props) {
  const [open, setOpen] = useState(false);
  /** Below Tailwind's `md`, where the picker is one column. Read on opening, so that Tab goes in the order shown. */
  const [narrow, setNarrow] = useState(false);
  const selectedDay = useRef<HTMLButtonElement>(null);
  const change = (next: boolean) => {
    if (next) setNarrow(!window.matchMedia("(min-width: 48rem)").matches);
    setOpen(next);
    if (!next) onClose?.();
  };

  const presetButtons = (
    <div key="presets" role="group" aria-label="Presets" className="grid shrink-0 grid-cols-2 gap-1 border-b p-2 md:flex md:flex-col">
      {presets.map((preset) => (
        <Button
          key={preset.name}
          type="button"
          variant="ghost"
          size="sm"
          aria-pressed={preset.pressed}
          onClick={() => {
            change(false);
            preset.onPick();
          }}
          className={cn("justify-start", preset.pressed && "bg-accent text-accent-foreground")}
        >
          {preset.name}
        </Button>
      ))}
    </div>
  );
  const typedDates = (
    <TypedDates
      key="typed"
      {...typed}
      onApply={(dates) => {
        change(false);
        typed.onApply(dates);
      }}
    />
  );

  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger render={<Button variant="outline" className={cn("min-w-0 flex-1 justify-start gap-2 px-2 sm:px-3 md:flex-none", className)} />} data-testid="date-trigger" aria-label={label} {...triggerData}>
        <CalendarDays className={cn("text-muted-foreground", !iconsOnPhone && "max-sm:hidden")} />
        {children}
        <ChevronDown className={cn("ml-auto text-muted-foreground", !iconsOnPhone && "max-sm:hidden")} />
      </PopoverTrigger>
      <PopoverContent aria-label="Choose dates" initialFocus={selectedDay} className="w-auto flex-col overflow-y-auto md:flex-row">
        <div className="flex shrink-0 flex-col md:w-40 md:border-r">{narrow ? [typedDates, presetButtons] : [presetButtons, typedDates]}</div>
        <div>
          <Months {...months} selectedRef={selectedDay} onPick={(date) => onPickDay(date) && change(false)} />
          {hint && (
            <p aria-live="polite" className="px-3 pb-3 text-center text-xs text-muted-foreground">
              {hint}
            </p>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
