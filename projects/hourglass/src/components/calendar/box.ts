import { MIN_BLOCK_PX, type Placed } from "@/lib/calendar/layout";
import type { CalendarEntry } from "./types";

/** Pixels at the top of a box that a short one above covers, rounded up to the 4px grid: the text starts below them. */
export const insetPx = ({ insetMinutes }: Placed<CalendarEntry>, ppm: number) => Math.ceil((insetMinutes * ppm) / 4) * 4;

/**
 * Where a block or stack sits in its column: top and height are its own minutes (never under the minimum), left and width
 * its lane. A short one stacks above the box whose first lines it covers.
 */
export function boxStyle({ startMinute, endMinute, column, columns, reservedPx }: Placed<CalendarEntry>, ppm: number) {
  const exact = (endMinute - startMinute) * ppm;
  const lane = `((100% - ${reservedPx}px) / ${columns})`;
  // The box past the last lane is the "+N" chip, in the room kept for it.
  const chip = column === columns;
  return {
    top: startMinute * ppm,
    height: Math.max(exact, MIN_BLOCK_PX),
    left: `calc(${lane} * ${column} + 1px)`,
    width: chip ? `${reservedPx - 2}px` : `calc(${lane} - 2px)`,
    zIndex: exact < MIN_BLOCK_PX ? 2 : 1,
  };
}
