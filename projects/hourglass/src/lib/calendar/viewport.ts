/** Where the grid opens and what is out of sight above or below. Pure: minutes of the day. */
import type { BlockEntry, DayBlock } from "./layout";

/** Where an empty past range opens. */
export const DEFAULT_OPEN_MINUTE = 7 * 60;

/**
 * The minute at the top of the grid on open: the earlier of an hour before now (when today is shown) and the first entry
 * that starts in the range. An entry carried over from the day before does not count, or every such week opens at 00:00.
 */
export function openMinute(days: readonly (readonly DayBlock<BlockEntry>[])[], nowMinute: number | null): number {
  const starts = days.flat().filter((b) => !b.continuesFromPrevious).map((b) => b.startMinute);
  if (nowMinute !== null) starts.push(nowMinute - 60);
  return starts.length ? Math.max(0, Math.min(...starts)) : DEFAULT_OPEN_MINUTE;
}

export type OffScreen = { above: number; below: number; nextAbove: Spot; nextBelow: Spot };
/** Where a block starts: the index of its day column and its minute. */
export type Spot = { day: number; minute: number };

/** Blocks wholly above or below the minutes on screen, and where the nearest of each starts. */
export function offScreen(days: readonly (readonly DayBlock<BlockEntry>[])[], top: number, bottom: number, minMinutes: number): OffScreen {
  const blocks = days.flatMap((list, day) => list.map((b) => ({ day, minute: b.startMinute, end: Math.max(b.endMinute, b.startMinute + minMinutes) })));
  const above = blocks.filter((b) => b.end <= top).sort((a, b) => b.minute - a.minute);
  const below = blocks.filter((b) => b.minute >= bottom).sort((a, b) => a.minute - b.minute);
  const spot = (b: (typeof blocks)[number] | undefined): Spot => ({ day: b?.day ?? 0, minute: b?.minute ?? 0 });
  return { above: above.length, below: below.length, nextAbove: spot(above[0]), nextBelow: spot(below[0]) };
}
