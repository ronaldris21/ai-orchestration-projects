import "server-only";
import { and, asc, eq, isNotNull, isNull, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/db/client";
import { clients, projects, timeEntries, type Project } from "@/db/schema";
import { DEFAULT_PROJECT_COLOR, toPaletteColor } from "@/lib/project-colors";
import {
  canManageCatalog,
  fail,
  forbidden,
  isUuid,
  nameContains,
  parseName,
  pgErrorCode,
  PG_FOREIGN_KEY_VIOLATION,
  PG_RESTRICT_VIOLATION,
  PG_UNIQUE_VIOLATION,
  type Failure,
  type ListOptions,
  type Result,
  type WorkspaceContext,
} from "./catalog-common";
import { canManageTeam } from "./roles";

export type { Project };
export type ProjectListItem = Project & { clientName: string | null };
export type ProjectListOptions = ListOptions & { clientId?: string | null };

export type ProjectInput = {
  name?: unknown;
  /** A client of the caller's workspace, or null for no client. Omit to leave unchanged on update. */
  clientId?: unknown;
  color?: unknown;
  billableByDefault?: unknown;
};

const NOT_FOUND = "Project not found";

function duplicate(name: string | undefined) {
  return fail("duplicate", `A project named ${name ? `"${name}"` : "like this"} already exists for this client`);
}

function scoped(ctx: WorkspaceContext, id: string): SQL {
  return and(eq(projects.id, id), eq(projects.workspaceId, ctx.workspace.id))!;
}

/** Projects of the caller's workspace with their client's name, sorted by name. Every role may list. */
export async function listProjects(
  ctx: WorkspaceContext,
  { status = "active", search, clientId }: ProjectListOptions = {},
): Promise<ProjectListItem[]> {
  const where: SQL[] = [eq(projects.workspaceId, ctx.workspace.id)];
  if (status === "active") where.push(isNull(projects.archivedAt));
  if (status === "archived") where.push(isNotNull(projects.archivedAt));
  const q = search?.trim();
  if (q) where.push(nameContains(projects.name, q));
  if (clientId === null) where.push(isNull(projects.clientId));
  else if (clientId !== undefined) {
    if (!isUuid(clientId)) return [];
    where.push(eq(projects.clientId, clientId));
  }
  const rows = await getDb()
    .select({ project: projects, clientName: clients.name })
    .from(projects)
    .leftJoin(clients, and(eq(clients.id, projects.clientId), eq(clients.workspaceId, projects.workspaceId)))
    .where(and(...where))
    .orderBy(asc(sql`lower(${projects.name})`), asc(projects.id));
  return rows.map((r) => ({ ...r.project, clientName: r.clientName }));
}

/**
 * Seconds of stopped entries per project over all time, in one query: the whole workspace for owners and admins, only
 * their own for members (the rule of the reports). A project without stopped time is not in the map.
 */
export async function trackedSecondsByProject(ctx: WorkspaceContext & { user: { id: string } }): Promise<Map<string, number>> {
  const where: SQL[] = [eq(timeEntries.workspaceId, ctx.workspace.id), isNotNull(timeEntries.projectId), isNotNull(timeEntries.durationSeconds)];
  if (!canManageTeam(ctx.role)) where.push(eq(timeEntries.userId, ctx.user.id));
  const rows = await getDb()
    .select({ projectId: timeEntries.projectId, seconds: sql<string>`sum(${timeEntries.durationSeconds})::bigint` })
    .from(timeEntries)
    .where(and(...where))
    .groupBy(timeEntries.projectId);
  return new Map(rows.map((r) => [r.projectId!, Number(r.seconds)]));
}

export async function getProject(ctx: WorkspaceContext, id: string): Promise<Project | null> {
  if (!isUuid(id)) return null;
  const [row] = await getDb().select().from(projects).where(scoped(ctx, id)).limit(1);
  return row ?? null;
}

type Fields = { name?: string; clientId?: string | null; color?: string; billableByDefault?: boolean };

/** Validates input fields. `partial` allows omitting any field (update); otherwise name is required. */
async function parseInput(ctx: WorkspaceContext, input: ProjectInput, partial: boolean): Promise<Fields | Failure> {
  const out: Fields = {};
  if (input.name !== undefined || !partial) {
    const name = parseName(input.name, "Project name");
    if (!name.ok) return fail("invalid", name.message);
    out.name = name.name;
  }
  if (input.color !== undefined) {
    const color = toPaletteColor(input.color);
    if (!color) return fail("invalid", "Pick a color from the palette");
    out.color = color;
  }
  if (input.billableByDefault !== undefined) {
    if (typeof input.billableByDefault !== "boolean") return fail("invalid", "Billable must be true or false");
    out.billableByDefault = input.billableByDefault;
  }
  if (input.clientId !== undefined) {
    if (input.clientId === null || input.clientId === "") out.clientId = null;
    else {
      // The client must belong to the caller's workspace. The composite FK enforces it too; this gives a clean error.
      const owned =
        isUuid(input.clientId) &&
        (
          await getDb()
            .select({ id: clients.id })
            .from(clients)
            .where(and(eq(clients.id, input.clientId), eq(clients.workspaceId, ctx.workspace.id)))
            .limit(1)
        ).length > 0;
      if (!owned) return fail("invalid", "Client not found");
      out.clientId = input.clientId as string;
    }
  }
  return out;
}

function mapWriteError(e: unknown, name: string | undefined): Failure {
  const code = pgErrorCode(e);
  if (code === PG_UNIQUE_VIOLATION) return duplicate(name);
  if (code === PG_FOREIGN_KEY_VIOLATION) return fail("invalid", "Client not found");
  throw e;
}

export async function createProject(ctx: WorkspaceContext, input: ProjectInput): Promise<Result<Project>> {
  if (!canManageCatalog(ctx.role)) return forbidden();
  const fields = await parseInput(ctx, input, false);
  if ("ok" in fields) return fields;
  try {
    const [row] = await getDb()
      .insert(projects)
      .values({
        workspaceId: ctx.workspace.id,
        name: fields.name!,
        clientId: fields.clientId ?? null,
        color: fields.color ?? DEFAULT_PROJECT_COLOR,
        billableByDefault: fields.billableByDefault ?? true,
      })
      .returning();
    return { ok: true, value: row! };
  } catch (e) {
    return mapWriteError(e, fields.name);
  }
}

export async function updateProject(ctx: WorkspaceContext, id: string, input: ProjectInput): Promise<Result<Project>> {
  if (!canManageCatalog(ctx.role)) return forbidden();
  if (!isUuid(id)) return fail("not_found", NOT_FOUND);
  const fields = await parseInput(ctx, input, true);
  if ("ok" in fields) return fields;
  if (Object.keys(fields).length === 0) {
    const current = await getProject(ctx, id);
    return current ? { ok: true, value: current } : fail("not_found", NOT_FOUND);
  }
  try {
    const [row] = await getDb().update(projects).set(fields).where(scoped(ctx, id)).returning();
    return row ? { ok: true, value: row } : fail("not_found", NOT_FOUND);
  } catch (e) {
    return mapWriteError(e, fields.name);
  }
}

async function setArchived(ctx: WorkspaceContext, id: string, archived: boolean): Promise<Result<Project>> {
  if (!canManageCatalog(ctx.role)) return forbidden();
  if (!isUuid(id)) return fail("not_found", NOT_FOUND);
  const [row] = await getDb()
    .update(projects)
    .set({ archivedAt: archived ? new Date() : null })
    .where(scoped(ctx, id))
    .returning();
  return row ? { ok: true, value: row } : fail("not_found", NOT_FOUND);
}

export function archiveProject(ctx: WorkspaceContext, id: string) {
  return setArchived(ctx, id, true);
}

export function restoreProject(ctx: WorkspaceContext, id: string) {
  return setArchived(ctx, id, false);
}

/** Hard delete. Refused while anything (time entries, from CLK-13 on) still references the project. */
export async function deleteProject(ctx: WorkspaceContext, id: string): Promise<Result<{ id: string }>> {
  if (!canManageCatalog(ctx.role)) return forbidden();
  if (!isUuid(id)) return fail("not_found", NOT_FOUND);
  try {
    const [row] = await getDb().delete(projects).where(scoped(ctx, id)).returning({ id: projects.id });
    return row ? { ok: true, value: row } : fail("not_found", NOT_FOUND);
  } catch (e) {
    const code = pgErrorCode(e);
    if (code === PG_FOREIGN_KEY_VIOLATION || code === PG_RESTRICT_VIOLATION) {
      return fail("in_use", "This project has time entries. Archive it instead.");
    }
    throw e;
  }
}
