/** The time grid's zoom: how many minutes one slot of a fixed height stands for. Smaller slots mean a taller day. */
export const SLOTS = [5, 10, 15, 30, 60, 120] as const;
export type Slot = (typeof SLOTS)[number];
export const DEFAULT_SLOT: Slot = 60;
export const SLOT_PX = 60;

/** The slot a URL asks for, or the default for anything that is not one of the steps. */
export const parseSlot = (raw: string | null | undefined): Slot => SLOTS.find((s) => String(s) === raw) ?? DEFAULT_SLOT;

export const pxPerMinute = (slot: Slot) => SLOT_PX / slot;

/** The next slot size in (-1 is finer), or the same one at an end of the scale. */
export const stepSlot = (slot: Slot, direction: 1 | -1): Slot => SLOTS[SLOTS.indexOf(slot) + direction] ?? slot;

/** Minutes between grid lines: the slot, with half hours under an hour-long one and hours under a two-hour one. */
export const lineStep = (slot: Slot) => (slot === 120 ? 60 : Math.min(slot, 30));

/** "12 AM" on the hour, "12:15 AM" between hours. 24:00 reads "12 AM" again. */
export function clockLabel(minute: number): string {
  const hour = Math.floor(minute / 60) % 24;
  const rest = minute % 60;
  return `${hour % 12 || 12}${rest ? `:${String(rest).padStart(2, "0")}` : ""} ${hour < 12 ? "AM" : "PM"}`;
}
