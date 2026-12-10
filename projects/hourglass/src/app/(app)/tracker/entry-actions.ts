"use server";

import { revalidatePath } from "next/cache";
import type { EntryView } from "@/components/tracker/entry-row";
import { continueEntry, duplicateEntry } from "@/server/entry-copy";
import { finishedRow } from "@/server/entry-row";
import { deleteEntry, restoreEntry, updateEntry, type EntryResult } from "@/server/time-entries";
import { failure, type TimerActionResult } from "./timer-types";

/** Every action here is a public endpoint: the server functions behind it check the id, the fields and the caller's access. */
function settle<T, U>(r: EntryResult<T>, map: (v: T) => U): TimerActionResult<U> {
  if (!r.ok) return failure(r);
  revalidatePath("/tracker");
  return { ok: true, value: map(r.value) };
}

/**
 * What a row edit may send: times are ISO strings with an offset. `billable` goes only when the user toggled it;
 * otherwise a newly set project decides. Anything else the client adds is dropped, and a field left out stays as it is.
 */
export type EntryEdit = { description?: string; billable?: boolean; startAt?: string; endAt?: string; projectId?: string | null; tagIds?: string[] };

export async function updateEntryAction(id: unknown, patch: EntryEdit): Promise<TimerActionResult<{ billable: boolean }>> {
  const input = patch && typeof patch === "object" ? patch : {};
  const { description, billable, startAt, endAt, projectId, tagIds } = input;
  return settle(await updateEntry(String(id), { description, billable, startAt, endAt, projectId, tagIds }), (e) => ({ billable: e.billable }));
}

export async function deleteEntryAction(id: unknown): Promise<TimerActionResult<{ undoToken: string }>> {
  return settle(await deleteEntry(String(id)), (d) => ({ undoToken: d.undoToken }));
}

/** `undoToken` is the only input: the server restores what it kept. */
export async function restoreEntryAction(undoToken: unknown): Promise<TimerActionResult<{ id: string }>> {
  return settle(await restoreEntry(undoToken), (e) => ({ id: e.id }));
}

export async function duplicateEntryAction(id: unknown): Promise<TimerActionResult<{ entry: EntryView }>> {
  return settle(await duplicateEntry(id), (view) => ({ entry: finishedRow(view)! }));
}

export async function continueEntryAction(id: unknown): Promise<TimerActionResult<{ id: string }>> {
  return settle(await continueEntry(id), (started) => ({ id: started.entry.id }));
}
