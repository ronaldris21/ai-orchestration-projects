import "server-only";
import { and, asc, eq, getTableColumns, inArray, isNotNull, isNull, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db/client";
import { clients, projects, type Client } from "@/db/schema";
import { line } from "@/lib/input";
import {
  canManageCatalog,
  catalogFilter,
  fail,
  forbidden,
  isUuid,
  parseName,
  pgErrorCode,
  PG_FOREIGN_KEY_VIOLATION,
  PG_UNIQUE_VIOLATION,
  type Failure,
  type ListOptions,
  type Result,
  type WorkspaceContext,
} from "./catalog-common";
import type { Executor, Tx } from "./entry-refs";
import { readPage, sortName, type Page } from "./paging";

export type { Client };

const NOT_FOUND = "Client not found";

function duplicate(name: string) {
  return fail("duplicate", `A client named "${name}" already exists`);
}

function scoped(ctx: WorkspaceContext, id: string): SQL {
  return and(eq(clients.id, id), eq(clients.workspaceId, ctx.workspace.id))!;
}

/** Clients of the caller's workspace, sorted by name. Every role may list (members need clients for pickers). */
export async function listClients(ctx: WorkspaceContext, options: ListOptions = {}): Promise<Client[]> {
  return getDb()
    .select()
    .from(clients)
    .where(and(...catalogFilter(clients, ctx, options)))
    .orderBy(asc(sql`lower(${clients.name})`), asc(clients.id));
}

/** One page of the Clients list, each with its count of active projects. Every role may read. */
export async function pageClients(ctx: WorkspaceContext, q: ListOptions & { page: number }): Promise<Page<Client & { activeProjects: number }>> {
  const where = and(...catalogFilter(clients, ctx, q));
  return readPage(getDb(), q.page, {
    count: (tx) => tx.$count(clients, where),
    rows: async (tx, { limit, offset }) => {
      const rows = await tx.select().from(clients).where(where).orderBy(asc(sortName(clients.name)), asc(clients.id)).limit(limit).offset(offset);
      const counts = await countActiveProjects(tx, ctx, rows.map((r) => r.id));
      return rows.map((r) => ({ ...r, activeProjects: counts[r.id] ?? 0 }));
    },
  });
}

export async function getClient(ctx: WorkspaceContext, id: string): Promise<Client | null> {
  if (!isUuid(id)) return null;
  const [row] = await getDb().select().from(clients).where(scoped(ctx, id)).limit(1);
  return row ?? null;
}

export async function createClient(ctx: WorkspaceContext, input: { name: unknown }): Promise<Result<Client>> {
  if (!canManageCatalog(ctx.role)) return forbidden();
  const name = parseName(input.name, "Client name");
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
  const name = parseName(input.name, "Client name");
  if (!name.ok) return fail("invalid", name.message);
  try {
    const [row] = await getDb().update(clients).set({ name: name.name }).where(scoped(ctx, id)).returning();
    return row ? { ok: true, value: row } : fail("not_found", NOT_FOUND);
  } catch (e) {
    if (pgErrorCode(e) === PG_UNIQUE_VIOLATION) return duplicate(name.name);
    throw e;
  }
}

/** A count of projects as a caller states it: what their screen showed, never what gets written. */
const projectCount = z.number().int().min(0).max(1_000_000);
const undoClaim = z.object({ stamp: line(40), count: projectCount });
const UNDO_STALE = "This archive can no longer be undone because the client has changed since. Nothing was restored.";

export type ArchivedClient = { client: Client; stamp: string; projectIds: string[] };
/** `activeProjects` is the live count, set when the archive was refused because the caller's count was out of date. */
export type ArchiveRefusal = Failure & { activeProjects?: number };

async function countActiveProjects(db: Executor, ctx: WorkspaceContext, clientIds?: string[]): Promise<Record<string, number>> {
  const ofClients = clientIds ? inArray(projects.clientId, clientIds) : isNotNull(projects.clientId);
  const rows = await db
    .select({ clientId: projects.clientId, n: sql<number>`count(*)::int` })
    .from(projects)
    .where(and(eq(projects.workspaceId, ctx.workspace.id), isNull(projects.archivedAt), ofClients))
    .groupBy(projects.clientId);
  return Object.fromEntries(rows.map((r) => [r.clientId!, r.n]));
}

/** Active projects per client of the caller's workspace (clients with none are absent). Every role may read. */
export function activeProjectCounts(ctx: WorkspaceContext): Promise<Record<string, number>> {
  return countActiveProjects(getDb(), ctx);
}

/**
 * An archive stamp as text with every microsecond Postgres holds, whatever the session's settings. A JS Date keeps
 * milliseconds only, so a stamp is handed out and compared as text.
 */
function stampText(column: AnyColumn): SQL<string> {
  return sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

/** Thrown inside a transaction to roll it back and answer with the refusal. */
class Refused extends Error {
  constructor(readonly refusal: ArchiveRefusal) {
    super("refused");
  }
}

async function unlessRefused<T>(work: (tx: Tx) => Promise<T>): Promise<{ ok: true; value: T } | ArchiveRefusal> {
  try {
    return { ok: true, value: await getDb().transaction(work) };
  } catch (e) {
    if (e instanceof Refused) return e.refusal;
    throw e;
  }
}

/** Why a conditional update of one client matched no row: it isn't the caller's, or it isn't in the state asked for. */
async function unmatched(tx: Tx, ctx: WorkspaceContext, id: string, stale: (name: string) => string): Promise<Refused> {
  const [row] = await tx.select({ name: clients.name }).from(clients).where(scoped(ctx, id));
  return new Refused(row ? fail("invalid", stale(row.name)) : fail("not_found", NOT_FOUND));
}

/**
 * Archives an active client and, in the same transaction, its active projects, all with one stamp. An archived client
 * keeps its stamp. `expectedProjects`, when sent, is the count the caller saw: a different live count archives nothing.
 */
export async function archiveClient(
  ctx: WorkspaceContext,
  id: string,
  expectedProjects?: unknown,
): Promise<{ ok: true; value: ArchivedClient } | ArchiveRefusal> {
  if (!canManageCatalog(ctx.role)) return forbidden();
  if (!isUuid(id)) return fail("not_found", NOT_FOUND);
  const expected = projectCount.optional().safeParse(expectedProjects);
  if (!expected.success) return fail("invalid", "That project count isn't valid");
  return unlessRefused(async (tx) => {
    // One conditional UPDATE, so of two callers at once only one stamps the client.
    const [row] = await tx
      .update(clients)
      .set({ archivedAt: sql`now()` })
      .where(and(scoped(ctx, id), isNull(clients.archivedAt)))
      .returning({ ...getTableColumns(clients), stamp: stampText(clients.archivedAt) });
    if (!row) throw await unmatched(tx, ctx, id, (name) => `"${name}" is already archived`);
    const { stamp, ...client } = row;
    const archived = await tx
      .update(projects)
      .set({ archivedAt: sql`now()` })
      .where(and(eq(projects.workspaceId, ctx.workspace.id), eq(projects.clientId, id), isNull(projects.archivedAt)))
      .returning({ id: projects.id });
    const n = archived.length;
    if (expected.data !== undefined && expected.data !== n) {
      const message = `"${client.name}" now has ${n || "no"} active project${n === 1 ? "" : "s"}. Check the number and confirm again.`;
      throw new Refused({ ...fail("invalid", message), activeProjects: n });
    }
    return { client, stamp, projectIds: archived.map((p) => p.id) };
  });
}

/** The projects an archived client's archive took with it, and the stamp `undoArchiveClient` restores them by. */
export type ArchivedWith = { stamp: string; count: number };

/** By client. A project archived by itself, earlier or later, has its own stamp and is not counted (CLK-156). */
async function readArchivedWith(db: Executor, ctx: WorkspaceContext, ids?: string[]): Promise<Record<string, ArchivedWith>> {
  const sameStamp = and(eq(projects.workspaceId, clients.workspaceId), eq(projects.clientId, clients.id), eq(projects.archivedAt, clients.archivedAt));
  const rows = await db
    .select({ clientId: clients.id, stamp: stampText(clients.archivedAt), count: sql<number>`count(*)::int` })
    .from(clients)
    .innerJoin(projects, sameStamp)
    .where(and(eq(clients.workspaceId, ctx.workspace.id), ids ? inArray(clients.id, ids) : undefined))
    .groupBy(clients.id);
  return Object.fromEntries(rows.map(({ clientId: id, ...withIt }) => [id, withIt]));
}

/**
 * Archived clients of the caller's workspace with projects archived along with them, among `ids` when given. Every role
 * may read.
 */
export function archivedWithClients(ctx: WorkspaceContext, ids?: string[]): Promise<Record<string, ArchivedWith>> {
  return readArchivedWith(getDb(), ctx, ids);
}

/**
 * Restores a client alone: its projects stay archived, and `archivedProjects` is how many there are. `expectedWithIt`,
 * when sent, is how many the caller saw archived along with the client. A different live number restores nothing, so
 * the choice to restore those too is not lost: a restored client has no stamp left to find them by.
 */
export async function restoreClient(
  ctx: WorkspaceContext,
  id: string,
  expectedWithIt?: unknown,
): Promise<Result<Client & { archivedProjects: number }>> {
  if (!canManageCatalog(ctx.role)) return forbidden();
  if (!isUuid(id)) return fail("not_found", NOT_FOUND);
  const expected = projectCount.optional().safeParse(expectedWithIt);
  if (!expected.success) return fail("invalid", "That project count isn't valid");
  return unlessRefused(async (tx) => {
    // The client's row first, as archive and Undo take it, so its stamp can't change while its projects are counted.
    const [client] = await tx.select({ name: clients.name }).from(clients).where(scoped(ctx, id)).for("no key update");
    if (!client) throw new Refused(fail("not_found", NOT_FOUND));
    if (expected.data !== undefined) {
      const n = (await readArchivedWith(tx, ctx, [id]))[id]?.count ?? 0;
      const message = `"${client.name}" now has ${n || "no"} project${n === 1 ? "" : "s"} archived with it. Choose Restore again.`;
      if (n !== expected.data) throw new Refused(fail("invalid", message));
    }
    const [row] = await tx.update(clients).set({ archivedAt: null }).where(scoped(ctx, id)).returning();
    const [left] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(projects)
      .where(and(eq(projects.workspaceId, ctx.workspace.id), eq(projects.clientId, id), isNotNull(projects.archivedAt)));
    return { ...row!, archivedProjects: left!.n };
  });
}

/**
 * Undo of one `archiveClient`. The caller's `stamp` and `count` are claims: the client must still carry that stamp, only
 * its projects with the same stamp are restored, and more of them than `count` means the claim is not about this archive.
 */
export async function undoArchiveClient(
  ctx: WorkspaceContext,
  id: string,
  claim: unknown,
): Promise<Result<{ client: Client; restored: number }>> {
  if (!canManageCatalog(ctx.role)) return forbidden();
  if (!isUuid(id)) return fail("not_found", NOT_FOUND);
  const sent = undoClaim.safeParse(claim);
  if (!sent.success) return fail("invalid", UNDO_STALE);
  const { stamp, count } = sent.data;
  return unlessRefused(async (tx) => {
    const [client] = await tx
      .update(clients)
      .set({ archivedAt: null })
      .where(and(scoped(ctx, id), eq(stampText(clients.archivedAt), stamp)))
      .returning();
    if (!client) throw await unmatched(tx, ctx, id, () => UNDO_STALE);
    const restored = await tx
      .update(projects)
      .set({ archivedAt: null })
      .where(and(eq(projects.workspaceId, ctx.workspace.id), eq(projects.clientId, id), eq(stampText(projects.archivedAt), stamp)))
      .returning({ id: projects.id });
    if (restored.length > count) throw new Refused(fail("invalid", UNDO_STALE));
    return { client, restored: restored.length };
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
