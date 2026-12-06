"use server";
// Data for the entry list (CLK-8). Windows are whole local weeks in the caller's time zone, so consecutive pages
// [before - 2 weeks, before) never overlap and never leave a gap.
import type { EntryView } from "@/components/tracker/entry-row";
import { addDays, startOfLocalDay } from "@/lib/time";
import { getContext } from "@/server/context";
import { listEntries } from "@/server/time-entries";

const PAGE_WEEKS = 2;
const CIVIL_DATE = /^\d{4}-\d{2}-\d{2}$/;

export type EntryPage = { entries: EntryView[]; from: string };

/**
 * The caller's finished entries that start in the two local weeks before `before` (a "YYYY-MM-DD" week start),
 * newest first. A running timer is left out: the timer bar shows it.
 */
export async function loadEntryPage(before: string): Promise<EntryPage> {
  if (!CIVIL_DATE.test(before) || Number.isNaN(Date.parse(before))) throw new Error("Invalid week.");
  const { user } = await getContext();
  const from = addDays(before, -7 * PAGE_WEEKS);
  const result = await listEntries({ from: startOfLocalDay(from, user.timezone), to: startOfLocalDay(before, user.timezone) });
  if (!result.ok) throw new Error(result.error);
  const entries: EntryView[] = [];
  for (const e of result.value) {
    if (e.endedAt === null || e.durationSeconds === null) continue;
    entries.push({ id: e.id, description: e.description, billable: e.billable, startedAt: e.startedAt, endedAt: e.endedAt, durationSeconds: e.durationSeconds });
  }
  return { entries, from };
}
