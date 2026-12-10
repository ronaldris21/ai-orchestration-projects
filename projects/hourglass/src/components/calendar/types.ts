import type { EntryView } from "@/components/tracker/entry-row";

/** An entry as the calendar draws it: a finished entry, or the running timer (no end and no duration yet). */
export type CalendarEntry = Omit<EntryView, "endedAt" | "durationSeconds"> & { endedAt: Date | null; durationSeconds: number | null };

/** A finished entry: what the tracker's row (and so the edit dialog) works on. */
export const isFinished = (e: CalendarEntry): e is EntryView => e.endedAt !== null && e.durationSeconds !== null;
