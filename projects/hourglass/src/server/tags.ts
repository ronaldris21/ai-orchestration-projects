import "server-only";
// Tags of the caller's workspace. Every function takes the context from getContext() (the session) and only reads or
// writes rows of ctx.workspace.id; ids and names from the client are re-validated here.
import { and, asc, eq, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db/client";
import { tags, type Tag, type WorkspaceRole } from "@/db/schema";
import { NAME_MAX_LENGTH, type NameCheck } from "@/lib/names";
import { catalogFilter, isUuid, parseName, pgErrorCode, PG_UNIQUE_VIOLATION } from "./catalog-common";
import { readPage, sortName, type Page } from "./paging";

export type { Tag };

/** What this module needs from `getContext()`. The workspace always comes from the session, never from input. */
export type TagContext = { workspace: { id: string }; role: WorkspaceRole };

export type TagFailureCode = "forbidden" | "not_found" | "duplicate" | "invalid";
export type TagFailure = { ok: false; error: TagFailureCode; message: string };
export type TagResult<T> = { ok: true; value: T } | TagFailure;

export type TagStatus = "active" | "archived" | "all";
export type ListTagsOptions = { status?: TagStatus; search?: string };

export const TAG_NAME_MAX = NAME_MAX_LENGTH;

/** Collapses whitespace in a tag name, checks it is 1–100 characters and refuses any other control character. */
export const normalizeTagName = (raw: unknown): NameCheck => parseName(raw, "Tag name");

export function parseTagStatus(value: unknown): TagStatus {
  return value === "archived" || value === "all" ? value : "active";
}

/** Any member may list and create tags. Renaming, archiving and restoring are for owners and admins. */
export function canManageTags(role: WorkspaceRole): boolean {
  return role === "owner" || role === "admin";
}

const NOT_FOUND = "Tag not found";

function fail(error: TagFailureCode, message: string): TagFailure {
  return { ok: false, error, message };
}

const forbidden = () => fail("forbidden", "Only workspace owners and admins can change tags");
const duplicate = (name: string) => fail("duplicate", `A tag named "${name}" already exists`);

function scoped(ctx: TagContext, id: string): SQL {
  return and(eq(tags.id, id), eq(tags.workspaceId, ctx.workspace.id))!;
}

/** Tags of the caller's workspace, sorted by name, filtered by archive status and a case-insensitive name search. */
export async function listTags(ctx: TagContext, options: ListTagsOptions = {}): Promise<Tag[]> {
  return getDb()
    .select()
    .from(tags)
    .where(and(...catalogFilter(tags, ctx, options)))
    .orderBy(asc(sql`lower(${tags.name})`), asc(tags.id));
}

/** One page of the Tags list. Every role may read. */
export function pageTags(ctx: TagContext, q: ListTagsOptions & { page: number }): Promise<Page<Tag>> {
  const where = and(...catalogFilter(tags, ctx, q));
  return readPage(getDb(), q.page, {
    count: (tx) => tx.$count(tags, where),
    rows: (tx, { limit, offset }) => tx.select().from(tags).where(where).orderBy(asc(sortName(tags.name)), asc(tags.id)).limit(limit).offset(offset),
  });
}

export async function createTag(ctx: TagContext, input: { name: unknown }): Promise<TagResult<Tag>> {
  const name = normalizeTagName(input.name);
  if (!name.ok) return fail("invalid", name.message);
  try {
    const [row] = await getDb().insert(tags).values({ workspaceId: ctx.workspace.id, name: name.name }).returning();
    return { ok: true, value: row! };
  } catch (e) {
    if (pgErrorCode(e) === PG_UNIQUE_VIOLATION) return duplicate(name.name);
    throw e;
  }
}

export async function renameTag(ctx: TagContext, id: unknown, input: { name: unknown }): Promise<TagResult<Tag>> {
  if (!canManageTags(ctx.role)) return forbidden();
  if (!isUuid(id)) return fail("not_found", NOT_FOUND);
  const name = normalizeTagName(input.name);
  if (!name.ok) return fail("invalid", name.message);
  try {
    const [row] = await getDb().update(tags).set({ name: name.name }).where(scoped(ctx, id)).returning();
    return row ? { ok: true, value: row } : fail("not_found", NOT_FOUND);
  } catch (e) {
    if (pgErrorCode(e) === PG_UNIQUE_VIOLATION) return duplicate(name.name);
    throw e;
  }
}

async function setArchived(ctx: TagContext, id: unknown, archived: boolean): Promise<TagResult<Tag>> {
  if (!canManageTags(ctx.role)) return forbidden();
  if (!isUuid(id)) return fail("not_found", NOT_FOUND);
  const [row] = await getDb()
    .update(tags)
    .set({ archivedAt: archived ? new Date() : null })
    .where(scoped(ctx, id))
    .returning();
  return row ? { ok: true, value: row } : fail("not_found", NOT_FOUND);
}

export function archiveTag(ctx: TagContext, id: unknown): Promise<TagResult<Tag>> {
  return setArchived(ctx, id, true);
}

export function restoreTag(ctx: TagContext, id: unknown): Promise<TagResult<Tag>> {
  return setArchived(ctx, id, false);
}
