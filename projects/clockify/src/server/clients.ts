import "server-only";
import { and, asc, eq, ilike, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db/client";
import { clients, type Client } from "@/db/schema";
import { escapeLike, normalizeName } from "@/lib/names";
import {
  canManageCatalog,
  fail,
  forbidden,
  isUuid,
  pgErrorCode,
  PG_FOREIGN_KEY_VIOLATION,
  PG_UNIQUE_VIOLATION,
  type ListOptions,
  type Result,
  type WorkspaceContext,
} from "./catalog-common";

export type { Client };

const NOT_FOUND = "Client not found";

function duplicate(name: string) {
  return fail("duplicate", `A client named "${name}" already exists`);
}

function scoped(ctx: WorkspaceContext, id: string): SQL {
  return and(eq(clients.id, id), eq(clients.workspaceId, ctx.workspace.id))!;
}

/** Clients of the caller's workspace, sorted by name. Every role may list (members need clients for pickers). */
export async function listClients(ctx: WorkspaceContext, { status = "active", search }: ListOptions = {}): Promise<Client[]> {
  const where: SQL[] = [eq(clients.workspaceId, ctx.workspace.id)];
  if (status === "active") where.push(isNull(clients.archivedAt));
  if (status === "archived") where.push(isNotNull(clients.archivedAt));
  const q = search?.trim();
  if (q) where.push(ilike(clients.name, `%${escapeLike(q)}%`));
  return getDb()
    .select()
    .from(clients)
    .where(and(...where))
    .orderBy(asc(sql`lower(${clients.name})`), asc(clients.id));
}

export async function getClient(ctx: WorkspaceContext, id: string): Promise<Client | null> {
  if (!isUuid(id)) return null;
  const [row] = await getDb().select().from(clients).where(scoped(ctx, id)).limit(1);
  return row ?? null;
}

export async function createClient(ctx: WorkspaceContext, input: { name: unknown }): Promise<Result<Client>> {
  if (!canManageCatalog(ctx.role)) return forbidden();
  const name = normalizeName(input.name, "Client name");
  if (!name.ok) return fail("invalid", name.message);
  try {
    const [row] = await getDb().insert(clients).values({ workspaceId: ctx.workspace.id, name: name.name }).returning();
    return { ok: true, value: row! };
  } catch (e) {
    if (pgErrorCode(e) === PG_UNIQUE_VIOLATION) return duplicate(name.name);
    throw e;
  }
}

export async function renameClient(ctx: WorkspaceContext, id: string, input: { name: unknown }): Promise<Result<Client>> {
  if (!canManageCatalog(ctx.role)) return forbidden();
  if (!isUuid(id)) return fail("not_found", NOT_FOUND);
  const name = normalizeName(input.name, "Client name");
  if (!name.ok) return fail("invalid", name.message);
  try {
    const [row] = await getDb().update(clients).set({ name: name.name }).where(scoped(ctx, id)).returning();
    return row ? { ok: true, value: row } : fail("not_found", NOT_FOUND);
  } catch (e) {
    if (pgErrorCode(e) === PG_UNIQUE_VIOLATION) return duplicate(name.name);
    throw e;
  }
}

async function setArchived(ctx: WorkspaceContext, id: string, archived: boolean): Promise<Result<Client>> {
  if (!canManageCatalog(ctx.role)) return forbidden();
  if (!isUuid(id)) return fail("not_found", NOT_FOUND);
  const [row] = await getDb()
    .update(clients)
    .set({ archivedAt: archived ? new Date() : null })
    .where(scoped(ctx, id))
    .returning();
  return row ? { ok: true, value: row } : fail("not_found", NOT_FOUND);
}

export function archiveClient(ctx: WorkspaceContext, id: string) {
  return setArchived(ctx, id, true);
}

export function restoreClient(ctx: WorkspaceContext, id: string) {
  return setArchived(ctx, id, false);
}

/** Hard delete. Refused while any project still points at the client (the FK raises and we report "in use"). */
export async function deleteClient(ctx: WorkspaceContext, id: string): Promise<Result<{ id: string }>> {
  if (!canManageCatalog(ctx.role)) return forbidden();
  if (!isUuid(id)) return fail("not_found", NOT_FOUND);
  try {
    const [row] = await getDb().delete(clients).where(scoped(ctx, id)).returning({ id: clients.id });
    return row ? { ok: true, value: row } : fail("not_found", NOT_FOUND);
  } catch (e) {
    if (pgErrorCode(e) === PG_FOREIGN_KEY_VIOLATION) {
      return fail("in_use", "This client still has projects. Archive it instead, or move or delete its projects first.");
    }
    throw e;
  }
}
