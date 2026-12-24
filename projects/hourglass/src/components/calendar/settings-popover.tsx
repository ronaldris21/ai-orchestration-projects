"use client";

import { Settings } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { parseSlot, SLOT_MINUTES, type SlotMinutes } from "@/lib/calendar/nav";

/** Calendar settings: the slot size the zoom buttons step through, picked directly. */
export function SettingsPopover({ slot, onSlot }: { slot: SlotMinutes; onSlot: (slot: SlotMinutes) => void }) {
  return (
    <Popover>
      <PopoverTrigger render={<Button variant="outline" size="icon" aria-label="Calendar settings" />}>
        <Settings aria-hidden />
      </PopoverTrigger>
      <PopoverContent aria-label="Calendar settings" className="w-56 gap-2 p-3">
        <p id="calendar-slot-label" className="text-sm font-medium">
          Slot size
        </p>
        <ToggleGroup aria-labelledby="calendar-slot-label" value={[String(slot)]} onValueChange={(v) => v[0] && onSlot(parseSlot(v[0]))} spacing={1} className="grid w-full grid-cols-3">
          {SLOT_MINUTES.map((m) => (
            <ToggleGroupItem key={m} value={String(m)} variant="outline">
              {m} min
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </PopoverContent>
    </Popover>
  );
}
