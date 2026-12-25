import "server-only";
// The Projects list, one page at a time (CLK-389): search, filters and sort run over every project of the workspace.
import { and, asc, desc, eq, inArray, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db/client";
import { clients, projects, timeEntries } from "@/db/schema";
import { canManageCatalog, catalogFilter, isUuid, type WorkspaceContext } from "./catalog-common";
import type { Executor, Tx } from "./entry-refs";
import { readPage, sortName, type Page } from "./paging";
import type { ProjectListItem, ProjectListOptions } from "./projects";

type Order = { sort: "name" | "client" | "tracked"; dir: "asc" | "desc" };
type Query = ProjectListOptions & Order & { page: number };
type PageContext = WorkspaceContext & { user: { id: string } };

export type ProjectPageRow = ProjectListItem & { trackedSeconds: number };

/**
 * Seconds of stopped entries per project. Owners and admins get the workspace's time; a member only their own, in what
 * is shown and in what is sorted. A running entry has no duration yet, so `sum` skips it; asking for `ended_at` too
 * would keep Postgres from answering from the index alone.
 */
export function trackedPerProject(db: Executor, ctx: PageContext, projectIds?: string[]) {
  const where: SQL[] = [eq(timeEntries.workspaceId, ctx.workspace.id)];
  if (!canManageCatalog(ctx.role)) where.push(eq(timeEntries.userId, ctx.user.id));
  where.push(projectIds ? inArray(timeEntries.projectId, projectIds) : isNotNull(timeEntries.projectId));
  return db
    .select({ projectId: timeEntries.projectId, seconds: sql<string | null>`sum(${timeEntries.durationSeconds})`.as("seconds") })
    .from(timeEntries)
    .where(and(...where))
    .groupBy(timeEntries.projectId);
}

/** `dir` turns only the sorted column: ties go up by name, and projects with no client stay last. */
function orderOf({ sort, dir }: Order, trackedSeconds: SQL.Aliased<string | null>): SQL[] {
  const turn = dir === "desc" ? desc : asc;
  const name = sortName(projects.name);
  const id = asc(projects.id);
  if (sort === "client") return [sql`${clients.id} is null`, turn(sortName(clients.name)), asc(name), id];
  if (sort === "tracked") return [turn(sql`coalesce(${trackedSeconds}, 0)`), asc(name), id];
  return [turn(name), id];
}

type Read = { where: SQL; order: Order; limit: number; offset: number };

async function projectRows(tx: Tx, ctx: PageContext, { where, order, limit, offset }: Read) {
  const all = trackedPerProject(tx, ctx).as("tracked");
  const select = () =>
    tx
      .select({ project: projects, clientName: clients.name })
      .from(projects)
      .leftJoin(clients, and(eq(clients.id, projects.clientId), eq(clients.workspaceId, projects.workspaceId)));
  // Only the tracked sort needs every project's sum; the others add up the page they show.
  const joined = order.sort === "tracked" ? select().leftJoin(all, eq(all.projectId, projects.id)) : select();
  const rows = await joined
    .where(where)
    .orderBy(...orderOf(order, all.seconds))
    .limit(limit)
    .offset(offset);
  const sums = await trackedPerProject(tx, ctx, rows.map((r) => r.project.id));
  const seconds = new Map(sums.map((s) => [s.projectId, Number(s.seconds)]));
  return rows.map((r) => ({ ...r.project, clientName: r.clientName, trackedSeconds: seconds.get(r.project.id) ?? 0 }));
}

/** `null` is the projects with no client; anything else that is not an id matches nothing. */
function clientClause(clientId: string | null | undefined): SQL | undefined {
  if (clientId === undefined) return undefined;
  if (clientId === null) return isNull(projects.clientId);
  return isUuid(clientId) ? eq(projects.clientId, clientId) : sql`false`;
}

async function hasProjects(ctx: PageContext): Promise<boolean> {
  const found = await getDb().select({ id: projects.id }).from(projects).where(eq(projects.workspaceId, ctx.workspace.id)).limit(1);
  return found.length > 0;
}

/**
 * One page of projects. Every role may list. `nothingYet`: the list is unfiltered and the workspace has no project at
 * all, archived ones included, so there is nothing to search or filter.
 */
export async function pageProjects(ctx: PageContext, q: Query): Promise<Page<ProjectPageRow> & { nothingYet: boolean }> {
  const where = and(...catalogFilter(projects, ctx, q), clientClause(q.clientId))!;
  const page = await readPage(getDb(), q.page, {
    count: (tx) => tx.$count(projects, where),
    rows: (tx, window) => projectRows(tx, ctx, { where, order: q, ...window }),
  });
  const unfiltered = (q.status ?? "active") === "active" && !q.search?.trim() && q.clientId === undefined;
  return { ...page, nothingYet: unfiltered && page.count === 0 && !(await hasProjects(ctx)) };
}
