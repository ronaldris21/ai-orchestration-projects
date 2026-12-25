/** Where the time grid is scrolled to, and what that leaves out of sight. Pure: minutes and pixels in, numbers out. */

/** The grid opens here when there is nothing to open on: an empty range that does not hold today. */
export const DEFAULT_OPEN_MINUTE = 7 * 60;
const LEAD_MINUTES = 60;

type Timed = { startMinute: number; continuesFromPrevious: boolean };

/**
 * The minute at the top of the grid on open: the earlier of "now minus an hour" (when today is shown) and the first
 * entry's start. The part of an entry that began the day before does not count, or one late night would open at 00:00.
 */
export function openMinute(blocks: readonly Timed[], nowMinute: number | null): number {
  const starts = blocks.filter((b) => !b.continuesFromPrevious).map((b) => b.startMinute);
  if (nowMinute !== null) starts.push(Math.max(0, nowMinute - LEAD_MINUTES));
  return starts.length ? Math.min(...starts) : DEFAULT_OPEN_MINUTE;
}

export type Span = { top: number; bottom: number };

/** The boxes wholly above and wholly below a window of `height` pixels scrolled to `scrollTop`, nearest first. */
export function outOfSight<S extends Span>(spans: readonly S[], scrollTop: number, height: number): { above: S[]; below: S[] } {
  return {
    above: spans.filter((s) => s.bottom <= scrollTop).sort((a, b) => b.top - a.top),
    below: spans.filter((s) => s.top >= scrollTop + height).sort((a, b) => a.top - b.top),
  };
}
