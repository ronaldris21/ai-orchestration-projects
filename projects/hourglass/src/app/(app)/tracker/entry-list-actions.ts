"use server";
import { z } from "zod";
import type { EntryView } from "@/components/tracker/entry-row";
import { addDays, startOfLocalDay } from "@/lib/time";
import { getContext } from "@/server/context";
import { displayRefs } from "@/server/entry-refs";
import { hasFinishedEntriesBefore } from "@/server/entry-history";
import { listEntries, type EntryResult } from "@/server/time-entries";

const PAGE_WEEKS = 2;

// Entries can only exist in 2000–2099 (CLK-4's entryInstant), so a page boundary outside 2000–2100 is forged.
const civilDate = z.iso
  .date()
  .refine((d) => addDays(d, 0) === d, "Not a calendar date.")
  .refine((d) => d >= "2000-01-01" && d <= "2100-12-31", "Out of range.");

export type EntryPage = { entries: EntryView[]; from: string; hasOlder: boolean };

/**
 * The caller's finished entries that start in the two local weeks before `before` ("YYYY-MM-DD"), newest first,
 * and whether any finished entry is older still. A running timer is left out. Bad input answers `invalid`.
 */
export async function loadEntryPage(before: unknown): Promise<EntryResult<EntryPage>> {
  const parsed = civilDate.safeParse(before);
  if (!parsed.success) return { ok: false, code: "invalid", error: "Invalid week." };
  const { user } = await getContext();
  const from = addDays(parsed.data, -7 * PAGE_WEEKS);
  const start = startOfLocalDay(from, user.timezone);
  const result = await listEntries({ from: start, to: startOfLocalDay(parsed.data, user.timezone) });
  if (!result.ok) return { ok: false, code: "invalid", error: "Invalid week." };
  const entries: EntryView[] = [];
  for (const e of result.value) {
    if (e.endedAt === null || e.durationSeconds === null) continue;
    entries.push({
      id: e.id,
      description: e.description,
      billable: e.billable,
      startedAt: e.startedAt,
      endedAt: e.endedAt,
      durationSeconds: e.durationSeconds,
      ...displayRefs(e),
    });
  }
  return { ok: true, value: { entries, from, hasOlder: await hasFinishedEntriesBefore(start) } };
}
