"use client";

import { Minus, Plus, Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SLOTS, slotLabel, zoomedIn, zoomedOut, type Slot } from "@/lib/calendar/zoom";

type Props = { slot: Slot; onChange: (slot: Slot) => void };

function SlotChoices({ slot, onChange }: Props) {
  return (
    <fieldset className="flex flex-col gap-1 p-2">
      <legend className="pb-2 text-sm font-medium">Time slot</legend>
      {SLOTS.map((s) => (
        <label key={s} className="relative flex cursor-pointer items-center">
          <input type="radio" name="calendar-slot" className="peer sr-only" checked={s === slot} onChange={() => onChange(s)} />
          <span className="flex h-8 w-full items-center justify-between rounded-md px-2 text-sm tabular-nums peer-checked:bg-accent peer-checked:font-semibold peer-checked:text-accent-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring hover:bg-accent/50">
            {slotLabel(s)}
          </span>
        </label>
      ))}
    </fieldset>
  );
}

const STEP = "data-disabled:opacity-50 data-disabled:hover:bg-transparent max-sm:size-7";

/** Zoom out, the calendar settings (the slot size by name, on a wide screen), zoom in. */
export function ZoomControl({ slot, onChange }: Props) {
  const inSlot = zoomedIn(slot);
  const outSlot = zoomedOut(slot);
  return (
    <div role="group" aria-label="Zoom" className="flex shrink-0 items-center rounded-md border border-input bg-card sm:gap-1">
      <Button type="button" variant="ghost" size="icon" className={STEP} aria-label="Zoom out" title="Zoom out" disabled={!outSlot} focusableWhenDisabled onClick={() => outSlot && onChange(outSlot)}>
        <Minus />
      </Button>
      <Popover>
        <PopoverTrigger
          aria-label={`${slotLabel(slot)}, calendar settings`}
          title="Calendar settings"
          className="inline-flex h-8 min-w-7 items-center justify-center gap-1 rounded-md px-1 text-sm font-medium tabular-nums outline-none transition-colors duration-(--duration-fast) hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-accent sm:px-2"
        >
          <Settings2 className="size-4" aria-hidden />
          <span className="hidden min-w-12 text-center sm:inline">{slotLabel(slot)}</span>
        </PopoverTrigger>
        <PopoverContent className="w-40" aria-label="Calendar settings">
          <SlotChoices slot={slot} onChange={onChange} />
        </PopoverContent>
      </Popover>
      <Button type="button" variant="ghost" size="icon" className={STEP} aria-label="Zoom in" title="Zoom in" disabled={!inSlot} focusableWhenDisabled onClick={() => inSlot && onChange(inSlot)}>
        <Plus />
      </Button>
    </div>
  );
}
