/** The calendar's zoom: the time one grid row stands for, and how tall that row is. Pure. */
export const SLOT_MINUTES = [5, 10, 15, 30, 60, 120] as const;
export type Slot = (typeof SLOT_MINUTES)[number];
export const DEFAULT_SLOT: Slot = 60;

/** The shortest a block is drawn: a line of text, and the smallest click target of WCAG 2.5.8. */
export const MIN_BLOCK_PX = 24;

/** Row heights: smaller slots get shorter rows, but the day as a whole still grows with every step in. */
const ROW_PX: Record<Slot, number> = { 5: 24, 10: 32, 15: 40, 30: 48, 60: 60, 120: 60 };

export const pxPerMinute = (slot: Slot): number => ROW_PX[slot] / slot;

export const parseSlot = (raw: string | null): Slot => SLOT_MINUTES.find((s) => String(s) === raw) ?? DEFAULT_SLOT;

export function slotLabel(slot: Slot): string {
  if (slot < 60) return `${slot} minutes`;
  return slot === 60 ? "1 hour" : "2 hours";
}

/** One step: "in" to a smaller slot (taller blocks), "out" to a larger one. The ends stay put. */
export function stepSlot(slot: Slot, direction: "in" | "out"): Slot {
  const next = SLOT_MINUTES.indexOf(slot) + (direction === "in" ? -1 : 1);
  return SLOT_MINUTES[next] ?? slot;
}
