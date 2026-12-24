/** The words a block, a chip and their lists say about an entry. */
import { timeRange } from "@/components/tracker/entry-labels";
import { entryDurationSeconds, formatDuration } from "@/lib/time";
import { DEFAULT_PROJECT_COLOR, PROJECT_COLOR_INK, toPaletteColor } from "@/lib/project-colors";
import type { CalendarEntry } from "./types";

export const WEEKDAY = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" });
export const WEEKDAY_LONG = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
export const noon = (date: string) => new Date(`${date}T12:00:00Z`);

/** A time of day as the gutter reads it: "6:53 AM". */
export const clockLabel = (minutes: number): string => {
  const hour = Math.floor(minutes / 60) % 24;
  return `${hour % 12 || 12}:${String(Math.floor(minutes) % 60).padStart(2, "0")} ${hour < 12 ? "AM" : "PM"}`;
};

export const secondsOf = (entry: CalendarEntry, now: Date): number => entry.durationSeconds ?? entryDurationSeconds(entry, now);

export const rangeText = (entry: CalendarEntry, now: Date, timeZone: string): string =>
  timeRange(entry.startedAt, entry.endedAt ?? new Date(Math.max(now.getTime(), entry.startedAt.getTime())), timeZone).text;

/** The text color that reads on a project's color (measured for the palette in project-colors.ts). */
export const inkOn = (color: string) => PROJECT_COLOR_INK[toPaletteColor(color) ?? DEFAULT_PROJECT_COLOR];

/**
 * A block's accessible name. It holds the block's visible words in their order (WCAG 2.5.3): description, project, then
 * the duration, or "Continued" on the second day of an entry across midnight.
 */
export function describeBlock(entry: CalendarEntry, { showsDuration, now, timeZone }: { showsDuration: boolean; now: Date; timeZone: string }): string {
  const duration = formatDuration(secondsOf(entry, now), "full");
  const parts = [
    entry.description || "(no description)",
    entry.project?.name,
    showsDuration ? duration : `Continued, ${duration}`,
    rangeText(entry, now, timeZone),
  ];
  return parts.filter(Boolean).join(", ");
}
