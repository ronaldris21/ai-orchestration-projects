"use server";

import { updateEntry } from "@/server/time-entries";

export type EntryRefsResult = { ok: true; value: { billable: boolean } } | { ok: false; error: string };

/**
 * Sets the project and/or tags of one of the caller's entries from an entry row. A field left out stays as it is.
 * `billable` is sent only when the user has already toggled it on this entry; otherwise a newly set project decides.
 * A server action is a public endpoint: updateEntry checks the id, the fields and the caller's access.
 */
export async function updateEntryRefsAction(id: unknown, patch: { projectId?: string | null; tagIds?: string[]; billable?: boolean }): Promise<EntryRefsResult> {
  const input = patch && typeof patch === "object" ? patch : {};
  const r = await updateEntry(String(id), { projectId: input.projectId, tagIds: input.tagIds, billable: input.billable });
  return r.ok ? { ok: true, value: { billable: r.value.billable } } : { ok: false, error: r.error };
}
