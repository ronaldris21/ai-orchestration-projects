"use server";
import { z } from "zod";
import type { EntryView } from "@/components/tracker/entry-row";
import { addDays, startOfLocalDay } from "@/lib/time";
import { getContext } from "@/server/context";
import { entryListEnd, hasFinishedEntriesBefore, listFinishedEntries } from "@/server/entry-history";
import type { EntryResult } from "@/server/time-entries";

const PAGE_WEEKS = 2;

// Entries can only exist in 2000–2099 (CLK-4's entryInstant) and a page starts at most two weeks before its oldest
// entry, so a date outside this is forged.
const civilDate = z.iso
  .date()
  .refine((d) => addDays(d, 0) === d, "Not a calendar date.")
  .refine((d) => d >= "1999-12-01" && d <= "2100-12-31", "Out of range.");

/**
 * `workspaceId` is whose entries these are: the session's can be changed by another tab. `readAt` is when the server read
 * them, by its clock: of two lists the later read is the newer, whichever reaches the browser's screen first.
 */
export type EntryPage = { entries: EntryView[]; from: string; hasOlder: boolean; workspaceId: string; readAt: number };

const INVALID = { ok: false, code: "invalid", error: "Invalid week." } as const;

async function page(from: string, before: string): Promise<EntryResult<EntryPage>> {
  const { user, workspace } = await getContext();
  const timeZone = user.timezone;
  const start = startOfLocalDay(from, timeZone);
  const readAt = Date.now(); // before the queries: a write that lands during them counts as later
  const entries = await listFinishedEntries(start, startOfLocalDay(before, timeZone));
  return { ok: true, value: { entries, from, hasOlder: await hasFinishedEntriesBefore(start), workspaceId: workspace.id, readAt } };
}

/**
 * The caller's finished entries that start in the two local weeks before `before` ("YYYY-MM-DD"), newest first,
 * and whether any finished entry is older still. A running timer is left out. Bad input answers `invalid`.
 */
export async function loadEntryPage(before: unknown): Promise<EntryResult<EntryPage>> {
  const parsed = civilDate.safeParse(before);
  if (!parsed.success) return INVALID;
  return page(addDays(parsed.data, -7 * PAGE_WEEKS), parsed.data);
}

/** The same, for everything from `from` to the end of this week: what a list that has loaded back to `from` shows. */
export async function loadEntriesSince(from: unknown): Promise<EntryResult<EntryPage>> {
  const parsed = civilDate.safeParse(from);
  if (!parsed.success) return INVALID;
  const { user } = await getContext();
  return page(parsed.data, entryListEnd(user));
}
