import "server-only";
import { and, asc, eq, inArray, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { clients, projects, type Client } from "@/db/schema";
import { normalizeName } from "@/lib/names";
import {
  canManageCatalog,
  fail,
  forbidden,
  isUuid,
  nameContains,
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
  if (q) where.push(nameContains(clients.name, q));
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

/** Most projects one Undo can restore: bounds the id list a caller can send. */
const MAX_UNDO_PROJECTS = 1000;
const undoProjects = z.array(z.guid()).max(MAX_UNDO_PROJECTS);

export type ArchivedClient = { client: Client; projectIds: string[] };

/** Active projects per client of the caller's workspace (clients with none are absent). Every role may read. */
export async function activeProjectCounts(ctx: WorkspaceContext): Promise<Record<string, number>> {
  const rows = await getDb()
    .select({ clientId: projects.clientId, n: sql<number>`count(*)::int` })
    .from(projects)
    .where(and(eq(projects.workspaceId, ctx.workspace.id), isNull(projects.archivedAt), isNotNull(projects.clientId)))
    .groupBy(projects.clientId);
  return Object.fromEntries(rows.map((r) => [r.clientId!, r.n]));
}

/** Archives the client and, in the same transaction, its active projects. Reports which projects it archived, so Undo can restore exactly those. */
export async function archiveClient(ctx: WorkspaceContext, id: string): Promise<Result<ArchivedClient>> {
  if (!canManageCatalog(ctx.role)) return forbidden();
  if (!isUuid(id)) return fail("not_found", NOT_FOUND);
  return getDb().transaction(async (tx) => {
    const now = new Date();
    const [client] = await tx.update(clients).set({ archivedAt: now }).where(scoped(ctx, id)).returning();
    if (!client) return fail("not_found", NOT_FOUND);
    const archived = await tx
      .update(projects)
      .set({ archivedAt: now })
      .where(and(eq(projects.workspaceId, ctx.workspace.id), eq(projects.clientId, id), isNull(projects.archivedAt)))
      .returning({ id: projects.id });
    return { ok: true as const, value: { client, projectIds: archived.map((p) => p.id) } };
  });
}

/** Restores a client alone. Its projects stay archived: restoring them is a separate choice. */
export async function restoreClient(ctx: WorkspaceContext, id: string): Promise<Result<Client>> {
  if (!canManageCatalog(ctx.role)) return forbidden();
  if (!isUuid(id)) return fail("not_found", NOT_FOUND);
  const [row] = await getDb().update(clients).set({ archivedAt: null }).where(scoped(ctx, id)).returning();
  return row ? { ok: true, value: row } : fail("not_found", NOT_FOUND);
}

/** Undo of `archiveClient`: restores the client and the named projects, but only ones that belong to it in this workspace. */
export async function undoArchiveClient(ctx: WorkspaceContext, id: string, projectIds: unknown): Promise<Result<Client>> {
  if (!canManageCatalog(ctx.role)) return forbidden();
  if (!isUuid(id)) return fail("not_found", NOT_FOUND);
  const sent = undoProjects.safeParse(projectIds);
  if (!sent.success) return fail("invalid", "Those projects can't be restored");
  return getDb().transaction(async (tx) => {
    const [client] = await tx.update(clients).set({ archivedAt: null }).where(scoped(ctx, id)).returning();
    if (!client) return fail("not_found", NOT_FOUND);
    if (sent.data.length > 0) {
      await tx
        .update(projects)
        .set({ archivedAt: null })
        .where(and(eq(projects.workspaceId, ctx.workspace.id), eq(projects.clientId, id), inArray(projects.id, sent.data)));
    }
    return { ok: true as const, value: client };
  });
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
