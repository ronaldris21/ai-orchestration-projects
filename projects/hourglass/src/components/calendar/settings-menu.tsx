import { Settings2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SLOTS, type Slot } from "@/lib/calendar/zoom";

const slotName = (slot: Slot) => (slot === 60 ? "1 hour" : slot === 120 ? "2 hours" : `${slot} minutes`);

/** The calendar's settings: the slot size the − and + buttons step through, picked directly. */
export function SettingsMenu({ slot, onSlot }: { slot: Slot; onSlot: (slot: Slot) => void }) {
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="outline" size="icon" className="size-9" aria-label="Calendar settings" title="Calendar settings" />}>
        <Settings2 />
      </PopoverTrigger>
      <PopoverContent className="w-48 p-2" aria-label="Calendar settings">
        <fieldset className="flex flex-col">
          <legend className="px-2 pb-1 text-xs font-medium text-muted-foreground">Time slot</legend>
          {SLOTS.map((s) => (
            <label key={s} className="flex h-8 cursor-pointer items-center gap-2 rounded-md px-2 text-sm hover:bg-accent hover:text-accent-foreground">
              <input type="radio" name="calendar-slot" className="size-4 accent-primary" checked={s === slot} onChange={() => onSlot(s)} />
              {slotName(s)}
            </label>
          ))}
        </fieldset>
      </PopoverContent>
    </Popover>
  );
}
