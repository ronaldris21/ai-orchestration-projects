"use client";

import { useSyncExternalStore } from "react";
import { DEFAULT_SLOT, parseSlot, type Slot } from "@/lib/calendar/zoom";

const KEY = "hg.calendar.zoom";
const CHANGED = "hg:calendar-zoom";

/** Survives a browser that refuses storage: the choice then lasts as long as the page. */
let held: string | null = null;

function read(): Slot {
  try {
    return parseSlot(localStorage.getItem(KEY) ?? held);
  } catch {
    return parseSlot(held);
  }
}

export function setSlot(slot: Slot) {
  held = String(slot);
  try {
    localStorage.setItem(KEY, held);
  } catch {}
  window.dispatchEvent(new Event(CHANGED));
}

function subscribe(changed: () => void) {
  window.addEventListener(CHANGED, changed);
  window.addEventListener("storage", changed);
  return () => {
    window.removeEventListener(CHANGED, changed);
    window.removeEventListener("storage", changed);
  };
}

const never = () => () => {};

/** The zoom this browser last used, and whether it has been read yet (the server only knows the default). */
export function useZoom() {
  const slot = useSyncExternalStore(subscribe, read, () => DEFAULT_SLOT);
  const ready = useSyncExternalStore(never, () => true, () => false);
  return { slot, ready };
}
