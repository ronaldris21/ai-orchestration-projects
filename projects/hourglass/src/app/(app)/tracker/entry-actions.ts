"use server";

import { revalidatePath } from "next/cache";
import type { EntryView } from "@/components/tracker/entry-row";
import type { TagChange } from "@/components/tracker/picker-types";
import { isUuid } from "@/server/catalog-common";
import { continueEntry, duplicateEntry } from "@/server/entry-copy";
import { finishedRow } from "@/server/entry-row";
import { deleteEntry, restoreEntry, updateEntry, type EntryResult, type NeedsConfirmation } from "@/server/time-entries";
import { toConcernsWire, type Confirmable } from "./concerns-wire";
import { failure, type TimerActionResult } from "./timer-types";

/** Every action here is a public endpoint: the server functions behind it check the id, the fields and the caller's access. */
function settle<T, U>(r: EntryResult<T>, map: (v: T) => U): TimerActionResult<U> {
  if (!r.ok) return failure(r);
  revalidatePath("/tracker");
  return { ok: true, value: map(r.value) };
}

/** Like `settle`, for a write that asks before it saves an overlap (CLK-219): the question goes back to the browser as it is. */
function settleAsking<T, U>(r: EntryResult<T> | NeedsConfirmation, map: (v: T) => U): Confirmable<U> {
  if (!r.ok && r.code === "confirm") return { ok: false, code: "confirm", error: r.error, concerns: toConcernsWire(r.concerns) };
  return settle(r, map);
}

/** What an id that can't name an entry, or an undo token, answers: the same as one that is gone. */
const NO_ENTRY = { ok: false, code: "not_found", error: "Time entry not found." } as const;
const NO_UNDO = { ok: false, code: "not_found", error: "This delete can no longer be undone." } as const;

/**
 * What a row edit may send: times are ISO strings with an offset. `billable` goes only with a click on `$`; a project
 * change sends none, and can only turn it on (a billable project on an entry that had none). `confirmed` answers the
 * overlap question of a start or end change. Tags go as what to add and remove (CLK-433). A time goes with `expected`, the times the row showed (CLK-422). Anything else the client adds is dropped, and a field left out stays as it is.
 */
export type EntryEdit = { description?: string; billable?: boolean; startAt?: string; endAt?: string; projectId?: string | null; tags?: TagChange; confirmed?: boolean; expected?: { startAt: string; endAt: string } };

export async function updateEntryAction(id: unknown, patch: EntryEdit): Promise<Confirmable<{ billable: boolean }>> {
  if (!isUuid(id)) return NO_ENTRY;
  const input = patch && typeof patch === "object" ? patch : {};
  const { description, billable, startAt, endAt, projectId, tags, confirmed, expected } = input;
  if ((startAt !== undefined || endAt !== undefined) && !expected) return { ok: false, code: "invalid", error: "Reload the page and try again." };
  return settleAsking(await updateEntry(id, { description, billable, startAt, endAt, projectId, tags, confirmed, expected }), (e) => ({ billable: e.billable }));
}

export async function deleteEntryAction(id: unknown): Promise<TimerActionResult<{ undoToken: string }>> {
  if (!isUuid(id)) return NO_ENTRY;
  return settle(await deleteEntry(id), (d) => ({ undoToken: d.undoToken }));
}

/** `undoToken` is the only input: the server restores what it kept. */
export async function restoreEntryAction(undoToken: unknown): Promise<TimerActionResult<{ id: string }>> {
  if (!isUuid(undoToken)) return NO_UNDO;
  return settle(await restoreEntry(undoToken), (e) => ({ id: e.id }));
}

export async function duplicateEntryAction(id: unknown, confirmed?: boolean): Promise<Confirmable<{ entry: EntryView }>> {
  return settleAsking(await duplicateEntry(id, { confirmed: confirmed === true }), (view) => ({ entry: finishedRow(view)! }));
}

export async function continueEntryAction(id: unknown): Promise<TimerActionResult<{ id: string }>> {
  return settle(await continueEntry(id), (started) => ({ id: started.entry.id }));
}
