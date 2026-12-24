"use client";

import { useLayoutEffect, useState } from "react";
import { DEFAULT_SLOT, parseSlot, type Slot } from "@/lib/calendar/zoom";

const KEY = "hourglass:calendar-slot";

/** The grid's slot size. The URL wins; without it, the last choice in this browser. A change is written to both. */
export function useZoom(fromUrl: Slot | null) {
  const [slot, setSlot] = useState<Slot>(fromUrl ?? DEFAULT_SLOT);
  useLayoutEffect(() => {
    const stored = fromUrl ? null : parseSlot(window.localStorage.getItem(KEY));
    // Storage is only readable in the browser; applied before the next paint.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (stored) setSlot(stored);
  }, [fromUrl]);
  const zoom = (next: Slot) => {
    setSlot(next);
    window.localStorage.setItem(KEY, String(next));
    const url = new URL(window.location.href);
    url.searchParams.set("slot", String(next));
    window.history.replaceState(null, "", url);
  };
  return [slot, zoom] as const;
}
