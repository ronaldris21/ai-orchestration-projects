import "server-only";
// Tags of the caller's workspace. Every function takes the context from getContext() (the session) and only reads or
// writes rows of ctx.workspace.id; ids and names from the client are re-validated here.
import { and, asc, eq, ilike, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db/client";
import { tags, type Tag, type WorkspaceRole } from "@/db/schema";
import { stripBidiControls } from "@/lib/text";
import { UUID } from "./workspaces";

export type { Tag };

/** What this module needs from `getContext()`. The workspace always comes from the session, never from input. */
export type TagContext = { workspace: { id: string }; role: WorkspaceRole };

export type TagFailureCode = "forbidden" | "not_found" | "duplicate" | "invalid";
export type TagFailure = { ok: false; error: TagFailureCode; message: string };
export type TagResult<T> = { ok: true; value: T } | TagFailure;

export type TagStatus = "active" | "archived" | "all";
export type ListTagsOptions = { status?: TagStatus; search?: string };

export const TAG_NAME_MAX = 100;

export type TagNameCheck = { ok: true; name: string } | { ok: false; message: string };

/** Trims (and collapses inner whitespace in) a tag name and checks it is 1–100 characters. */
export function normalizeTagName(raw: unknown): TagNameCheck {
  if (typeof raw !== "string") return { ok: false, message: "Tag name is required" };
  const name = stripBidiControls(raw.normalize("NFC")).trim().replace(/\s+/g, " ");
  if (name.length === 0) return { ok: false, message: "Tag name is required" };
  if (name.length > TAG_NAME_MAX) return { ok: false, message: `Tag name must be ${TAG_NAME_MAX} characters or fewer` };
  return { ok: true, name };
}

export function parseTagStatus(value: unknown): TagStatus {
  return value === "archived" || value === "all" ? value : "active";
}

/** Any member may list and create tags. Renaming, archiving and restoring are for owners and admins. */
export function canManageTags(role: WorkspaceRole): boolean {
  return role === "owner" || role === "admin";
}

const NOT_FOUND = "Tag not found";
const PG_UNIQUE_VIOLATION = "23505";

function fail(error: TagFailureCode, message: string): TagFailure {
  return { ok: false, error, message };
}

const forbidden = () => fail("forbidden", "Only workspace owners and admins can change tags");
const duplicate = (name: string) => fail("duplicate", `A tag named "${name}" already exists`);

/** Postgres SQLSTATE of an error, looking through Drizzle's query-error wrapper. */
function pgErrorCode(error: unknown): string | undefined {
  for (let e: unknown = error, depth = 0; e && typeof e === "object" && depth < 4; depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

/** Escapes LIKE wildcards so the search box matches its text literally. */
function escapeLike(text: string): string {
  return text.replace(/[\\%_]/g, (c) => `\\${c}`);
}

function scoped(ctx: TagContext, id: string): SQL {
  return and(eq(tags.id, id), eq(tags.workspaceId, ctx.workspace.id))!;
}

/** Tags of the caller's workspace, sorted by name, filtered by archive status and a case-insensitive name search. */
export async function listTags(ctx: TagContext, { status = "active", search }: ListTagsOptions = {}): Promise<Tag[]> {
  const where: SQL[] = [eq(tags.workspaceId, ctx.workspace.id)];
  if (status === "active") where.push(isNull(tags.archivedAt));
  if (status === "archived") where.push(isNotNull(tags.archivedAt));
  const q = search?.trim();
  if (q) where.push(ilike(tags.name, `%${escapeLike(q)}%`));
  return getDb()
    .select()
    .from(tags)
    .where(and(...where))
    .orderBy(asc(sql`lower(${tags.name})`), asc(tags.id));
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
  if (typeof id !== "string" || !UUID.test(id)) return fail("not_found", NOT_FOUND);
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
  if (typeof id !== "string" || !UUID.test(id)) return fail("not_found", NOT_FOUND);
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
