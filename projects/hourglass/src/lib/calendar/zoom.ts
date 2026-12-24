/** The calendar's zoom: the slot size of one grid row, and how tall a minute is drawn at each. Pure. */

export const SLOTS = [5, 10, 15, 30, 60, 120] as const;
export type Slot = (typeof SLOTS)[number];
export const DEFAULT_SLOT: Slot = 60;

/** The shortest a block is drawn, so it stays a target (WCAG 2.5.8) with a line of text. */
export const MIN_BLOCK_PX = 24;

/** One row's height per slot. A minute gets taller at every step in. */
const ROW_PX: Record<Slot, number> = { 5: 24, 10: 32, 15: 32, 30: 48, 60: 60, 120: 48 };

export const pxPerMinute = (slot: Slot): number => ROW_PX[slot] / slot;

export const parseSlot = (value: unknown): Slot => SLOTS.find((s) => String(s) === value) ?? DEFAULT_SLOT;

/** One step in (a smaller slot), or null at the finest. */
export const zoomedIn = (slot: Slot): Slot | null => SLOTS[SLOTS.indexOf(slot) - 1] ?? null;

/** One step out (a larger slot), or null at the coarsest. */
export const zoomedOut = (slot: Slot): Slot | null => SLOTS[SLOTS.indexOf(slot) + 1] ?? null;

export const slotLabel = (slot: Slot): string => (slot < 60 ? `${slot} min` : `${slot / 60} h`);
