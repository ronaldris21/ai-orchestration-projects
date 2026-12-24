import { MIN_BLOCK_PX, type Placed } from "@/lib/calendar/layout";
import type { CalendarEntry } from "./types";

/**
 * Where a block or stack sits in its column: top and height are its own minutes (never under the minimum), left and width
 * its lane. A short one stacks above the box whose first lines it covers.
 */
export function boxStyle({ startMinute, endMinute, column, columns }: Placed<CalendarEntry>, ppm: number) {
  const exact = (endMinute - startMinute) * ppm;
  return {
    top: startMinute * ppm,
    height: Math.max(exact, MIN_BLOCK_PX),
    left: `calc(${(column / columns) * 100}% + 1px)`,
    width: `calc(${100 / columns}% - 2px)`,
    zIndex: exact < MIN_BLOCK_PX ? 2 : 1,
  };
}
