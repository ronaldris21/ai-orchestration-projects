"use client";

import { useSyncExternalStore } from "react";
import { DEFAULT_SLOT, parseSlot, type Slot } from "@/lib/calendar/zoom";

const KEY = "hourglass.calendar.slot";
const listeners = new Set<() => void>();
let chosen: Slot | null = null;

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** The slot chosen in this tab, else the stored one. Storage can be blocked: the choice then lasts as long as the tab. */
function read(): Slot {
  if (chosen) return chosen;
  try {
    return parseSlot(window.localStorage.getItem(KEY));
  } catch {
    return DEFAULT_SLOT;
  }
}

export function setSlot(slot: Slot) {
  chosen = slot;
  try {
    window.localStorage.setItem(KEY, String(slot));
  } catch {
    // Blocked storage: `chosen` still holds it.
  }
  for (const listener of listeners) listener();
}

/** The zoom level. The server renders the default; the browser switches to the stored one as it hydrates. */
export const useSlot = (): Slot => useSyncExternalStore(subscribe, read, () => DEFAULT_SLOT);

const never = () => () => {};

/** False in the server's HTML and while hydrating, true afterwards. */
export const useHydrated = (): boolean =>
  useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
