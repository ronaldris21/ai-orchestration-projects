import "server-only";
// Shared pieces of the clients and projects modules: the caller's workspace context, write permission, result type
// and the mapping from Postgres constraint errors to user-facing failures.

import { eq, isNotNull, isNull, type Column, type SQL } from "drizzle-orm";
import type { WorkspaceRole } from "@/db/schema";
import { line } from "@/lib/input";
import { NAME_MAX_LENGTH, normalizeName, type NameCheck } from "@/lib/names";
import { nameContains } from "./search";

export { isUuid, pgErrorCode, PG_FOREIGN_KEY_VIOLATION, PG_RESTRICT_VIOLATION, PG_UNIQUE_VIOLATION } from "./pg-errors";
export { nameContains };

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

/** A stored name, and the only kind of search text that can match one. */
const nameText = line(NAME_MAX_LENGTH);

/** A client, project or tag name as a write stores it. normalizeName is also the form's check, so zod stays on this side. */
export function parseName(raw: unknown, label: string): NameCheck {
  const name = normalizeName(raw, label);
  if (!name.ok || nameText.safeParse(name.name).success) return name;
  return { ok: false, message: `${label} can't contain control characters` };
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
