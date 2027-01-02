import "server-only";
// What a time entry points at: its project and tags (owner: CLK-13). Every function takes the workspace from the
// caller's session. A project or tag that is missing and one that belongs to another workspace get the same answer, so
// an id says nothing about other workspaces. The reads and writes here run inside the entry's transaction.
import { and, asc, desc, eq, getTableColumns, inArray, notInArray, sql, type SQL } from "drizzle-orm";
import type { Executor, Tx } from "@/db/client";
import { clients, projects, tags, timeEntries, timeEntryTags, type TimeEntry } from "@/db/schema";
import type { ProjectRef, TagRef } from "@/components/tracker/picker-types";
import { PG_FOREIGN_KEY_VIOLATION } from "./catalog-common";

export type { Executor, Tx };

export type EntryProject = { id: string; name: string; color: string; clientName: string | null; archived: boolean };
export type EntryTag = { id: string; name: string; archived: boolean };
export type EntryView = TimeEntry & { project: EntryProject | null; tags: EntryTag[] };
export type RefProblem = { field: "projectId" | "tagIds"; message: string };

const PROJECT_NOT_FOUND: RefProblem = { field: "projectId", message: "Project not found." };
const TAG_NOT_FOUND: RefProblem = { field: "tagIds", message: "Tag not found." };
/** A project that is gone breaks both keys, and Postgres names the one it checks first (CLK-135). */
const PROJECT_FKS = new Set(["time_entries_project_id_projects_id_fk", "time_entries_project_fk"]);
const TAG_FK = "time_entry_tags_tag_fk";

/** The project in `workspaceId`; an archived one is accepted only when it is `keepId`, the one the entry already has. */
export async function checkProject(
  ex: Executor,
  workspaceId: string,
  projectId: string,
  keepId: string | null,
): Promise<{ ok: true; billableByDefault: boolean } | { ok: false; problem: RefProblem }> {
  const [p] = await ex
    .select({ archivedAt: projects.archivedAt, billableByDefault: projects.billableByDefault })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.workspaceId, workspaceId)))
    .limit(1);
  if (!p) return { ok: false, problem: PROJECT_NOT_FOUND };
  if (p.archivedAt && projectId !== keepId) return { ok: false, problem: { field: "projectId", message: "This project is archived." } };
  return { ok: true, billableByDefault: p.billableByDefault };
}

/** Every id is a tag of `workspaceId`; an archived one is accepted only when it is in `keep` (already on the entry). */
export async function checkTags(ex: Executor, workspaceId: string, ids: readonly string[], keep: readonly string[]): Promise<RefProblem | null> {
  if (ids.length === 0) return null;
  const rows = await ex
    .select({ id: tags.id, archivedAt: tags.archivedAt })
    .from(tags)
    .where(and(eq(tags.workspaceId, workspaceId), inArray(tags.id, [...ids])));
  if (rows.length !== new Set(ids).size) return TAG_NOT_FOUND;
  if (rows.some((t) => t.archivedAt && !keep.includes(t.id))) return { field: "tagIds", message: "This tag is archived." };
  return null;
}

export async function currentTagIds(ex: Executor, workspaceId: string, entryId: string): Promise<string[]> {
  const rows = await ex
    .select({ tagId: timeEntryTags.tagId })
    .from(timeEntryTags)
    .where(and(eq(timeEntryTags.timeEntryId, entryId), eq(timeEntryTags.workspaceId, workspaceId)));
  return rows.map((r) => r.tagId);
}

/** Makes the entry's links exactly `ids`: drops the others and adds the missing ones. The caller has checked the ids. */
export async function replaceTags(ex: Executor, workspaceId: string, entryId: string, ids: readonly string[]): Promise<void> {
  const mine = and(eq(timeEntryTags.timeEntryId, entryId), eq(timeEntryTags.workspaceId, workspaceId));
  await ex.delete(timeEntryTags).where(ids.length ? and(mine, notInArray(timeEntryTags.tagId, [...ids])) : mine);
  if (ids.length) {
    await ex
      .insert(timeEntryTags)
      .values(ids.map((tagId) => ({ timeEntryId: entryId, tagId, workspaceId })))
      .onConflictDoNothing();
  }
}

/** Newest start first; entries that start together, oldest created first. The id makes the order total, so pages never overlap. */
export const NEWEST_FIRST = [desc(timeEntries.startedAt), asc(timeEntries.createdAt), desc(timeEntries.id)];

/**
 * Entries matching `where`, each with its project (and the project's client name) and its tags, in one statement. The
 * joins also require the project and client to be in the entry's own workspace, so a bad row can't show another
 * workspace's names. Tags come from a correlated subquery, so entries never multiply. `window` reads one page of them.
 */
export async function loadEntryViews(ex: Executor, where: SQL | undefined, orderBy: SQL[], window?: { limit: number; offset: number }): Promise<EntryView[]> {
  const entryTags = sql<EntryTag[]>`coalesce((
    select json_agg(json_build_object('id', t.id, 'name', t.name, 'archived', t.archived_at is not null) order by lower(t.name), t.id)
    from time_entry_tags l join tags t on t.workspace_id = l.workspace_id and t.id = l.tag_id
    where l.time_entry_id = ${timeEntries.id} and l.workspace_id = ${timeEntries.workspaceId}), '[]'::json)`;
  const query = ex
    .select({
      entry: getTableColumns(timeEntries),
      project: { id: projects.id, name: projects.name, color: projects.color, archivedAt: projects.archivedAt },
      clientName: clients.name,
      tags: entryTags,
    })
    .from(timeEntries)
    .leftJoin(projects, and(eq(projects.id, timeEntries.projectId), eq(projects.workspaceId, timeEntries.workspaceId)))
    .leftJoin(clients, and(eq(clients.id, projects.clientId), eq(clients.workspaceId, projects.workspaceId)))
    .where(where)
    .orderBy(...orderBy);
  const rows = await (window ? query.limit(window.limit).offset(window.offset) : query);
  return rows.map((r) => ({
    ...r.entry,
    project: r.project ? { id: r.project.id, name: r.project.name, color: r.project.color, clientName: r.clientName, archived: r.project.archivedAt !== null } : null,
    tags: r.tags,
  }));
}

const ENTRY_PAGE = 500;

/**
 * Every entry matching `where`, newest first, a page at a time, so that they are never all in memory. The ids are read
 * first and in order, which costs one sort for all pages. `tx` is a repeatable read: the pages are parts of one moment.
 */
export async function eachEntryPage(tx: Tx, where: SQL | undefined, onPage: (entries: EntryView[]) => void | Promise<void>): Promise<void> {
  const ids = await tx.select({ id: timeEntries.id }).from(timeEntries).where(where).orderBy(...NEWEST_FIRST);
  for (let at = 0; at < ids.length; at += ENTRY_PAGE) {
    const page = ids.slice(at, at + ENTRY_PAGE).map((row) => row.id);
    await onPage(await loadEntryViews(tx, inArray(timeEntries.id, page), NEWEST_FIRST));
  }
}

/** Maps a foreign-key violation from a project or tag deleted after the check (a race) to the "not found" problem. */
export function refViolation(err: unknown): RefProblem | null {
  for (let e: unknown = err, depth = 0; e && typeof e === "object" && depth < 4; e = (e as { cause?: unknown }).cause, depth++) {
    const pg = e as { code?: string; constraint_name?: string };
    if (pg.code !== PG_FOREIGN_KEY_VIOLATION) continue;
    if (PROJECT_FKS.has(pg.constraint_name ?? "")) return PROJECT_NOT_FOUND;
    if (pg.constraint_name === TAG_FK) return TAG_NOT_FOUND;
  }
  return null;
}

/** The project and tags of an entry as the pickers and rows show them: ids and display names, nothing else. */
export function displayRefs(e: Pick<EntryView, "project" | "tags">): { project: ProjectRef | null; tags: TagRef[] } {
  const p = e.project;
  return { project: p && { id: p.id, name: p.name, color: p.color, clientName: p.clientName }, tags: e.tags.map((t) => ({ id: t.id, name: t.name })) };
}
