// Writes one generated workspace into the database: accounts and workspace through the generic helpers, then the
// product's own rows, all through the one writer it is given (a transaction, for the customer seed).
import { sum } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { billableRates, clients, projects, tags, timeEntries, timeEntryTags, user, workspaceMembers, workspaces } from "@/db/schema";
import type { Db } from "@/server/workspaces";
import { createWorkspaceWithMembers, insertAccounts, type SeedAccount, type Writer } from "./accounts";
import type { SeedSummary } from "./generate";
import type { GeneratedWorkspace } from "./types";

const CHUNK = 1000;

export type SeedTable = "user" | "account" | "workspaces" | "workspace_members" | "clients" | "projects" | "tags" | "time_entries" | "time_entry_tags" | "billable_rates";
export type Inserted = Partial<Record<SeedTable, number>>;

async function insertChunked<T>(rows: readonly T[], insert: (chunk: T[]) => Promise<unknown>): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK) await insert(rows.slice(i, i + CHUNK));
}

/** `hashes` maps a user id to the password hash it signs in with. Returns how many rows went into each table. */
export async function writeWorkspace(db: Writer, gen: GeneratedWorkspace, hashes: ReadonlyMap<string, string>): Promise<Inserted> {
  const accounts: SeedAccount[] = gen.users.map((u) => {
    const passwordHash = hashes.get(u.id);
    if (!passwordHash) throw new Error(`no password hash for ${u.email}`);
    return { id: u.id, name: u.name, email: u.email, timezone: u.timezone, createdAt: u.createdAt, passwordHash };
  });
  await insertAccounts(db, accounts);
  const workspaceId = gen.workspace.id;
  await createWorkspaceWithMembers(db, { ...gen.workspace, members: gen.members });

  await insertChunked(gen.clients, (rows) => db.insert(clients).values(rows));
  await insertChunked(gen.projects, (rows) => db.insert(projects).values(rows));
  await insertChunked(gen.tags, (rows) => db.insert(tags).values(rows));
  await insertChunked(gen.entries, (rows) => db.insert(timeEntries).values(rows));
  await insertChunked(gen.entryTags, (rows) => db.insert(timeEntryTags).values(rows.map((t) => ({ timeEntryId: t.entryId, tagId: t.tagId, workspaceId }))));
  await insertChunked(gen.rates, (rows) => db.insert(billableRates).values(rows));
  return {
    user: gen.users.length,
    account: gen.users.length,
    workspaces: 1,
    workspace_members: gen.members.length,
    clients: gen.clients.length,
    projects: gen.projects.length,
    tags: gen.tags.length,
    time_entries: gen.entries.length,
    time_entry_tags: gen.entryTags.length,
    billable_rates: gen.rates.length,
  };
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
