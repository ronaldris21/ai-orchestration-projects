import { DEFAULT_PROJECT_COLOR, PROJECT_COLOR_INK, toPaletteColor } from "@/lib/project-colors";
import type { Formatter } from "@/lib/format";
import { entryDurationSeconds } from "@/lib/time";
import { runningRange } from "./calendar-edits";
import type { CalendarEntry } from "./types";

/** The text color that reads on a project's color (measured for the palette in project-colors.ts). */
export const inkOn = (color: string) => PROJECT_COLOR_INK[toPaletteColor(color) ?? DEFAULT_PROJECT_COLOR];

/** What an entry says about itself, in the user's formats: its name, its length and its times (a running one ends "now"). */
export function entryText(entry: CalendarEntry, now: Date, fmt: Formatter) {
  return {
    name: entry.description || "(no description)",
    duration: fmt.duration(entry.durationSeconds ?? entryDurationSeconds(entry, now)),
    times: entry.endedAt ? fmt.timeRange(entry.startedAt, entry.endedAt).text : runningRange(entry.startedAt, now, fmt),
  };
}
