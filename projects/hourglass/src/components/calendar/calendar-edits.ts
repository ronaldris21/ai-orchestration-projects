import { applyEdits, type Edits } from "@/components/tracker/entry-edits";
import type { Formatter } from "@/lib/format";
import { localDate } from "@/lib/time";
import { isFinished, type CalendarEntry } from "./types";

/**
 * The calendar's entries with this tab's edits on top. Finished entries follow the tracker's rules (`applyEdits`); the
 * running timer takes the same patches and is hidden once deleted.
 */
export function applyCalendarEdits(entries: readonly CalendarEntry[], edits: Edits): CalendarEntry[] {
  const running = entries.filter((e) => !isFinished(e) && !edits.removed.includes(e.id));
  return [...applyEdits(entries.filter(isFinished), edits), ...running.map((e) => ({ ...e, ...edits.patched[e.id] }))];
}

/** A running timer's range: its start and "now", with the start's date when that is not today. */
export function runningRange(startedAt: Date, now: Date, fmt: Formatter): string {
  const day = localDate(startedAt, fmt.timeZone);
  const date = day === localDate(now, fmt.timeZone) ? "" : `${fmt.date(day)}, `;
  return `${date}${fmt.time(startedAt)} – now`;
}
