import type { Formatter } from "@/lib/format";
import { formatClock } from "@/lib/time";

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

/** In the user's time format: "12 AM" on the hour and "12:15 AM" between hours, or "00:00" and "00:15". 24:00 reads like 00:00. */
export const clockLabel = (minute: number, fmt: Formatter) => fmt.wallClock(formatClock(minute)).replace(":00 ", " ");
