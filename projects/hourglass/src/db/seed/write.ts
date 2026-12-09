// Writes one generated workspace into the database: accounts and workspace through the generic helpers, then the
// product's own rows. The entry-to-project link and entry tags land with CLK-13's columns and table.
import { sum } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { clients, projects, tags, timeEntries, user, workspaceMembers, workspaces } from "@/db/schema";
import type { Db } from "@/server/workspaces";
import { createWorkspaceWithMembers, insertAccounts, type SeedAccount } from "./accounts";
import type { SeedSummary } from "./generate";
import type { GeneratedWorkspace } from "./types";

const CHUNK = 1000;

async function insertChunked<T>(rows: readonly T[], insert: (chunk: T[]) => Promise<unknown>): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK) await insert(rows.slice(i, i + CHUNK));
}

/** `hashes` maps a user id to the password hash it signs in with. */
export async function writeWorkspace(db: Db, gen: GeneratedWorkspace, hashes: ReadonlyMap<string, string>): Promise<string> {
  const accounts: SeedAccount[] = gen.users.map((u) => {
    const passwordHash = hashes.get(u.id);
    if (!passwordHash) throw new Error(`no password hash for ${u.email}`);
    return { id: u.id, name: u.name, email: u.email, timezone: u.timezone, createdAt: u.createdAt, passwordHash };
  });
  await insertAccounts(db, accounts);

  const owner = gen.members.find((m) => m.role === "owner");
  if (!owner) throw new Error(`${gen.workspace.name} has no owner`);
  const workspaceId = await createWorkspaceWithMembers(db, {
    name: gen.workspace.name,
    ownerId: owner.userId,
    others: gen.members.filter((m) => m !== owner),
  });

  await insertChunked(gen.clients, (rows) => db.insert(clients).values(rows.map((c) => ({ ...c, workspaceId }))));
  await insertChunked(gen.projects, (rows) => db.insert(projects).values(rows.map((p) => ({ id: p.id, workspaceId, clientId: p.clientId, name: p.name, color: p.color, billableByDefault: p.billableByDefault, createdAt: p.createdAt }))));
  await insertChunked(gen.tags, (rows) => db.insert(tags).values(rows.map((t) => ({ ...t, workspaceId }))));
  await insertChunked(gen.entries, (rows) =>
    db.insert(timeEntries).values(
      rows.map((e) => ({
        id: e.id,
        workspaceId,
        userId: e.userId,
        description: e.description,
        startedAt: e.startedAt,
        endedAt: e.endedAt,
        durationSeconds: e.durationSeconds,
        billable: e.billable,
        createdBy: e.createdBy,
        createdAt: e.createdAt,
        updatedAt: e.updatedAt,
      })),
    ),
  );
  return workspaceId;
}

export type DbSummary = Omit<SeedSummary, "entryTags">;

/** Row counts per table and total tracked hours, read back from the database. */
export async function readSummary(db: Db): Promise<DbSummary> {
  const n = (table: PgTable) => db.$count(table);
  const [seconds] = await db.select({ total: sum(timeEntries.durationSeconds) }).from(timeEntries);
  return {
    workspaces: await n(workspaces),
    users: await n(user),
    members: await n(workspaceMembers),
    clients: await n(clients),
    projects: await n(projects),
    tags: await n(tags),
    entries: await n(timeEntries),
    totalHours: Math.round((Number(seconds?.total ?? 0) / 3600) * 10) / 10,
  };
}
