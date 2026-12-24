/** The words a block, a chip and their lists say about an entry. */
import type { Formatter } from "@/lib/format";
import { entryDurationSeconds, formatClock } from "@/lib/time";
import { DEFAULT_PROJECT_COLOR, PROJECT_COLOR_INK, toPaletteColor } from "@/lib/project-colors";
import { runningRange } from "./calendar-edits";
import type { CalendarEntry } from "./types";

export const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });
export const WEEKDAY_LONG = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
export const noon = (date: string) => new Date(`${date}T12:00:00Z`);

/** A time of day in the user's time format, without AM or PM: "6:53". */
export const clockLabel = (minutes: number, fmt: Formatter): string => fmt.wallClock(formatClock(Math.floor(minutes) % 1440), true);

export const secondsOf = (entry: CalendarEntry, now: Date): number => entry.durationSeconds ?? entryDurationSeconds(entry, now);

export const rangeText = (entry: CalendarEntry, now: Date, fmt: Formatter): string =>
  entry.endedAt ? fmt.timeRange(entry.startedAt, entry.endedAt).text : runningRange(entry.startedAt, new Date(Math.max(now.getTime(), entry.startedAt.getTime())), fmt);

/** The text color that reads on a project's color (measured for the palette in project-colors.ts). */
export const inkOn = (color: string) => PROJECT_COLOR_INK[toPaletteColor(color) ?? DEFAULT_PROJECT_COLOR];

/**
 * A block's accessible name. It holds the block's visible words in their order (WCAG 2.5.3): description, project, then
 * the duration, or "Continued" on the second day of an entry across midnight.
 */
export function describeBlock(entry: CalendarEntry, { showsDuration, now, fmt }: { showsDuration: boolean; now: Date; fmt: Formatter }): string {
  const duration = fmt.duration(secondsOf(entry, now));
  const parts = [
    entry.description || "(no description)",
    entry.project?.name,
    showsDuration ? duration : `Continued, ${duration}`,
    rangeText(entry, now, fmt),
  ];
  return parts.filter(Boolean).join(", ");
}
