import "server-only";
// Copies of one of the caller's own finished entries (CLK-9): duplicate (a finished entry with the same fields and
// times) and continue (a new running timer with the same description, billable flag, project and tags). The source is
// found by id inside the caller's own workspace and user, so an id from anywhere else is "not found" and nothing is
// read from the client but the id. An owner or admin copies only their own entries too: the copy would be theirs.
import { and, eq, isNotNull } from "drizzle-orm";
import { getDb } from "@/db/client";
import { timeEntries, type TimeEntry } from "@/db/schema";
import { getContext } from "./context";
import { loadEntryViews, type EntryView } from "./entry-refs";
import { createEntry, startTimer, type EntryResult, type StoppedTimer } from "./time-entries";
import { UUID } from "./workspaces";

const NOT_FOUND = "Time entry not found.";
const notFound = (): EntryResult<never> => ({ ok: false, code: "not_found", error: NOT_FOUND });

async function ownFinished(id: unknown): Promise<EntryView | null> {
  if (typeof id !== "string" || !UUID.test(id)) return null;
  const { user, workspace } = await getContext();
  const [row] = await loadEntryViews(
    getDb(),
    and(eq(timeEntries.id, id), eq(timeEntries.workspaceId, workspace.id), eq(timeEntries.userId, user.id), isNotNull(timeEntries.endedAt)),
    [],
  );
  return row ?? null;
}

const refsOf = (e: EntryView) => ({ projectId: e.project?.id ?? null, tagIds: e.tags.map((t) => t.id) });

/**
 * A new finished entry with `id`'s description, billable flag, project, tags, start and end. It sorts right after the
 * original (same start, created later), and is saved without the overlap question: duplicating is explicit intent (CLK-184).
 * An archived project or tag is refused like for any new entry.
 */
export async function duplicateEntry(id: unknown): Promise<EntryResult<EntryView>> {
  const source = await ownFinished(id);
  if (!source?.endedAt) return notFound();
  const created = await createEntry({ description: source.description, billable: source.billable, startAt: source.startedAt, endAt: source.endedAt, ...refsOf(source), confirmed: true });
  if (!created.ok) return created;
  const { user, workspace } = await getContext();
  const [view] = await loadEntryViews(getDb(), and(eq(timeEntries.id, created.value.id), eq(timeEntries.workspaceId, workspace.id), eq(timeEntries.userId, user.id)), []);
  return view ? { ok: true, value: view } : notFound();
}

/** Starts a timer like `id`'s entry, stopping the caller's running timer at the same instant. */
export async function continueEntry(id: unknown): Promise<EntryResult<{ entry: TimeEntry; previous: StoppedTimer | null }>> {
  const source = await ownFinished(id);
  if (!source) return notFound();
  return startTimer({ description: source.description, billable: source.billable, ...refsOf(source) });
}
