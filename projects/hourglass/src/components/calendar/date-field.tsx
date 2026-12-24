"use client";

import { CalendarDays, ChevronDown } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { Months, type MonthsProps } from "./months";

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
  /** A line under the months, for a picker that takes more than one click. */
  hint?: string;
  onClose?: () => void;
};

/** The one date control: a field that names the dates and opens presets beside two months. */
export function DateField({ label, children, className, iconsOnPhone, triggerData, presets, months, onPickDay, hint, onClose }: Props) {
  const [open, setOpen] = useState(false);
  const selectedDay = useRef<HTMLButtonElement>(null);
  const change = (next: boolean) => {
    setOpen(next);
    if (!next) onClose?.();
  };

  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger render={<Button variant="outline" className={cn("min-w-0 flex-1 justify-start gap-2 px-2 sm:px-3 md:flex-none", className)} />} data-ux="date-trigger" aria-label={label} {...triggerData}>
        <CalendarDays className={cn("text-muted-foreground", !iconsOnPhone && "max-sm:hidden")} />
        {children}
        <ChevronDown className={cn("ml-auto text-muted-foreground", !iconsOnPhone && "max-sm:hidden")} />
      </PopoverTrigger>
      <PopoverContent aria-label="Choose dates" initialFocus={selectedDay} className="w-auto flex-col overflow-y-auto md:flex-row">
        <div role="group" aria-label="Presets" className="grid shrink-0 grid-cols-2 gap-1 border-b p-2 md:flex md:w-32 md:flex-col md:border-r md:border-b-0">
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
