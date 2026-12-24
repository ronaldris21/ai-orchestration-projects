import type { EntryView } from "@/components/tracker/entry-row";
import type { DayBlock, Share } from "@/lib/calendar/layout";

/** An entry as the calendar draws it: a finished entry, or the running timer (no end and no duration yet). */
export type CalendarEntry = Omit<EntryView, "endedAt" | "durationSeconds"> & { endedAt: Date | null; durationSeconds: number | null };

/** A finished entry: what the tracker's row (and so the edit dialog) works on. */
export const isFinished = (e: CalendarEntry): e is EntryView => e.endedAt !== null && e.durationSeconds !== null;

/** One column of the grid: its blocks, the tracked total, and that total split by project color. */
export type CalendarDay = { date: string; blocks: DayBlock<CalendarEntry>[]; total: number; shares: Share[] };

/** The empty slot a new entry starts from: a civil date and two minutes of its day. */
export type NewSlot = { date: string; start: number; end: number };
