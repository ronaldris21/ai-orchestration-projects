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

export type OffScreen = { above: number; below: number; nextAbove: number; nextBelow: number };

/** Blocks wholly above or below the minutes on screen, and where the nearest of each starts. */
export function offScreen(days: readonly (readonly DayBlock<BlockEntry>[])[], top: number, bottom: number, minMinutes: number): OffScreen {
  const blocks = days.flat();
  const above = blocks.filter((b) => Math.max(b.endMinute, b.startMinute + minMinutes) <= top).map((b) => b.startMinute);
  const below = blocks.filter((b) => b.startMinute >= bottom).map((b) => b.startMinute);
  return {
    above: above.length,
    below: below.length,
    nextAbove: above.length ? Math.max(...above) : 0,
    nextBelow: below.length ? Math.min(...below) : 0,
  };
}
