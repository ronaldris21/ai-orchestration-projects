import { timeRange } from "@/components/tracker/entry-labels";
import { DEFAULT_PROJECT_COLOR, PROJECT_COLOR_INK, toPaletteColor } from "@/lib/project-colors";
import { entryDurationSeconds, formatDuration } from "@/lib/time";
import type { CalendarEntry } from "./types";

/** The text color that reads on a project's color (measured for the palette in project-colors.ts). */
export const inkOn = (color: string) => PROJECT_COLOR_INK[toPaletteColor(color) ?? DEFAULT_PROJECT_COLOR];

/** What an entry says about itself: its name, its length and its clock times (a running one ends now). */
export function entryText(entry: CalendarEntry, now: Date, timeZone: string) {
  const seconds = entry.durationSeconds ?? entryDurationSeconds(entry, now);
  const end = entry.endedAt ?? new Date(entry.startedAt.getTime() + seconds * 1000);
  return {
    name: entry.description || "(no description)",
    duration: formatDuration(seconds, "full"),
    times: timeRange(entry.startedAt, end, timeZone).text,
  };
}
