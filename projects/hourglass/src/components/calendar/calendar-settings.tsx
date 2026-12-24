"use client";

import { Settings } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SLOT_MINUTES, slotLabel } from "@/lib/calendar/zoom";
import { cn } from "@/lib/utils";
import { setSlot, useSlot } from "./use-zoom";

/** Calendar options. For now the one there is: how much time a grid row stands for. */
export function CalendarSettings() {
  const slot = useSlot();
  return (
    <Popover>
      <PopoverTrigger aria-label="Calendar settings" title="Calendar settings" className={cn(buttonVariants({ variant: "outline" }), "size-9 gap-0 px-0")}>
        <Settings />
      </PopoverTrigger>
      <PopoverContent align="end" className="w-56 overflow-y-auto p-2" aria-label="Calendar settings">
        <fieldset>
          <legend className="px-2 pb-1 text-xs font-medium text-muted-foreground">Row size (zoom)</legend>
          {SLOT_MINUTES.map((minutes) => (
            <label key={minutes} className="flex h-8 cursor-pointer items-center gap-2 rounded-sm px-2 text-sm hover:bg-accent">
              <input type="radio" name="calendar-slot" className="size-4 accent-primary" checked={minutes === slot} onChange={() => setSlot(minutes)} />
              {slotLabel(minutes)}
            </label>
          ))}
        </fieldset>
      </PopoverContent>
    </Popover>
  );
}
