import { MIN_BLOCK_PX } from "@/lib/calendar/zoom";

type Placed = { startMinute: number; endMinute: number; column: number; columns: number };

/** Where a box is drawn in its day column: top and height are its minutes (never under 24px), the width is its lane. */
export function boxStyle({ startMinute, endMinute, column, columns }: Placed, ppm: number) {
  const length = (endMinute - startMinute) * ppm;
  return {
    top: startMinute * ppm,
    height: Math.max(length, MIN_BLOCK_PX),
    left: `calc(${(column / columns) * 100}% + 1px)`,
    width: `calc(${100 / columns}% - 2px)`,
    // A box held at the minimum height reaches past its end, so it sits on top of what starts there.
    zIndex: length < MIN_BLOCK_PX ? 2 : 1,
  };
}

/** What every box in a day column shares. */
export const BOX =
  "absolute flex flex-col items-stretch justify-start overflow-hidden rounded-sm py-1 text-left text-xs leading-4 outline-none transition-shadow duration-(--duration-fast) hover:ring-2 hover:ring-ring focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 focus-visible:ring-offset-background";
