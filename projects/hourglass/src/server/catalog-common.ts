import "server-only";
// Shared pieces of the clients and projects modules: the caller's workspace context, write permission, result type
// and the mapping from Postgres constraint errors to user-facing failures.

import { eq, ilike, isNotNull, isNull, sql, type Column, type SQL } from "drizzle-orm";
import { z } from "zod";
import type { WorkspaceRole } from "@/db/schema";
import { line } from "@/lib/input";
import { escapeLike, NAME_MAX_LENGTH, normalizeName, type NameCheck } from "@/lib/names";

export type Role = WorkspaceRole;

/** What these modules need from `getContext()`. The workspace always comes from the session, never from input. */
export type WorkspaceContext = { workspace: { id: string }; role: Role };

export type FailureCode = "forbidden" | "not_found" | "duplicate" | "invalid" | "in_use";
export type Failure = { ok: false; error: FailureCode; message: string };
export type Result<T> = { ok: true; value: T } | Failure;

export type ArchiveStatus = "active" | "archived" | "all";
export type ListOptions = { status?: ArchiveStatus; search?: string };

export function fail(error: FailureCode, message: string): Failure {
  return { ok: false, error, message };
}

/** Owners and admins manage clients, projects and tags; members only read them. */
export function canManageCatalog(role: Role): boolean {
  return role === "owner" || role === "admin";
}

export function forbidden(): Failure {
  return fail("forbidden", "Only workspace owners and admins can change this");
}

/** A malformed id can't name a row, so callers treat it as not found instead of letting Postgres raise 22P02. */
export function isUuid(value: unknown): value is string {
  return z.guid().safeParse(value).success;
}

/** A stored name, and the only kind of search text that can match one. */
const nameText = line(NAME_MAX_LENGTH);

/** A client, project or tag name as a write stores it. normalizeName is also the form's check, so zod stays on this side. */
export function parseName(raw: unknown, label: string): NameCheck {
  const name = normalizeName(raw, label);
  if (!name.ok || nameText.safeParse(name.name).success) return name;
  return { ok: false, message: `${label} can't contain control characters` };
}

/**
 * The list search: values containing `q`. Text no value can hold (over `max` characters, a control character) matches
 * no row. `max` is for columns that are not names.
 */
export function nameContains(column: Column, q: string, max = NAME_MAX_LENGTH): SQL {
  return line(max).safeParse(q).success ? ilike(column, `%${escapeLike(q)}%`) : sql`false`;
}

/** What every catalog list filters by: the caller's workspace, the archive status (active unless said) and the search. */
export function catalogFilter(
  table: { workspaceId: Column; archivedAt: Column; name: Column },
  ctx: Pick<WorkspaceContext, "workspace">,
  { status = "active", search }: ListOptions,
): SQL[] {
  const where: SQL[] = [eq(table.workspaceId, ctx.workspace.id)];
  if (status === "active") where.push(isNull(table.archivedAt));
  if (status === "archived") where.push(isNotNull(table.archivedAt));
  const q = search?.trim();
  if (q) where.push(nameContains(table.name, q));
  return where;
}

/** Postgres SQLSTATE of an error, looking through Drizzle's query-error wrapper. */
export function pgErrorCode(error: unknown): string | undefined {
  for (let e: unknown = error, depth = 0; e && typeof e === "object" && depth < 4; depth++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

export const PG_UNIQUE_VIOLATION = "23505";
export const PG_FOREIGN_KEY_VIOLATION = "23503";
/** What an `ON DELETE RESTRICT` foreign key raises when a delete is refused (NO ACTION raises 23503 instead). */
export const PG_RESTRICT_VIOLATION = "23001";
