/** The grid's time scale: the slot sizes the zoom steps through, and how tall a minute is drawn at each. Pure. */
export const SLOT_MINUTES = [5, 10, 15, 30, 60, 120] as const;
export type Slot = (typeof SLOT_MINUTES)[number];
export const DEFAULT_SLOT: Slot = 60;

export const PX_PER_MINUTE: Record<Slot, number> = { 5: 8, 10: 4, 15: 3, 30: 2, 60: 1, 120: 0.5 };

/** The next slot size in (smaller slots, taller blocks) or out, staying put at the ends. */
export function stepSlot(slot: Slot, direction: "in" | "out"): Slot {
  return SLOT_MINUTES[SLOT_MINUTES.indexOf(slot) + (direction === "in" ? -1 : 1)] ?? slot;
}

export function parseSlot(raw: unknown): Slot | null {
  return SLOT_MINUTES.find((s) => String(s) === raw) ?? null;
}

export const slotLabel = (slot: Slot) => (slot < 60 ? `${slot} min` : `${slot / 60} h`);
