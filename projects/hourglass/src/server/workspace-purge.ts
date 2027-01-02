import "server-only";
// Removes a deleted workspace for good once its `purge_at` has passed (CLK-444). This is the only code that does.
// - Short batches, each its own transaction, so no lock is held long. Stopping halfway is safe: what is left is hidden
//   already (liveWorkspace) and the next run goes on.
// - Each batch locks the workspace row and reads the date again, and each DELETE names the workspace and the date
//   itself. No date, or one that is ahead, means nothing is touched, so a restore stops it between two batches.
// Threats and tests: docs/security.md, "Deleting a workspace".
import { type SQL, notInArray, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import { getDb } from "@/db/client";
import { billableRates, clients, projects, tags, timeEntries, timeEntryTombstones, workspaceInvites, workspaceMembers, workspaces } from "@/db/schema";
import { type AppInfo, workspaceOverdueLine, workspacePurgeLine } from "@/lib/error-log";
import { type AppDb, PURGE_LOCK_TIMEOUT_MS } from "./tombstone-purge";

/**
 * Members and invites first, so a version that does not know `purge_at` can't open a partly removed workspace. Then
 * children before parents. Projects are few per batch: each one is checked against time_entries.
 */
export const PURGE_ORDER: readonly { table: PgTable; batch: number }[] = [
  { table: workspaceMembers, batch: 500 },
  { table: workspaceInvites, batch: 500 },
  { table: timeEntryTombstones, batch: 500 },
  { table: timeEntries, batch: 500 },
  { table: billableRates, batch: 500 },
  { table: projects, batch: 50 },
  { table: clients, batch: 500 },
  { table: tags, batch: 500 },
];

/** Tables the purge leaves to a cascade, each with the reason. */
export const LEFT_TO_CASCADE: Readonly<Record<string, string>> = {
  time_entry_tags: "goes with its time entry (primary key starts with time_entry_id)",
  workspace_currency_changes: "a history the app only adds to and reads, a few rows per workspace",
  billing_checkouts: "purchases somebody started, a few rows per workspace",
  billing_open_checkouts: "at most one row per workspace, keyed by it",
  billing_subscriptions: "kept on purpose, with workspace_id set to null: until the provider has stopped, somebody is still charged",
};

/** bigint of "hrglwspg": distinct from the migration, seed and tombstone purge lock keys. */
export const WORKSPACE_PURGE_LOCK_KEY = "7526191642847703143";
export const WORKSPACE_PURGE_BUDGET_MS = 10_000;

/** `deleted` counts the workspace's own row too, and leaves out rows that went by a cascade. */
export type WorkspacePurge = { workspaceId: string; deleted: number; done: boolean };

/** A purge that failed: how far it got, with the error as its cause. */
export class WorkspacePurgeFailed extends Error {
  constructor(
    readonly purge: WorkspacePurge,
    cause: unknown,
  ) {
    super("workspace purge failed", { cause });
  }
}

const deleteRows = (table: PgTable, workspaceId: string, limit: number) => sql`
  delete from ${table}
  where workspace_id = ${workspaceId}
    and ctid = any(array(select ctid from ${table} where workspace_id = ${workspaceId} limit ${limit}))
    and exists (select 1 from ${workspaces} w where w.id = ${workspaceId} and w.purge_at <= now())`;

const deleteWorkspace = (workspaceId: string) => sql`delete from ${workspaces} where id = ${workspaceId} and purge_at <= now()`;

/** One short transaction. "busy": another process purges. "stopped": the workspace is no longer due, or its row is held. */
async function purgeBatch(db: AppDb, workspaceId: string, statement: SQL): Promise<number | "busy" | "stopped"> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('lock_timeout', ${`${PURGE_LOCK_TIMEOUT_MS}ms`}, true)`);
    const [lock] = await tx.execute<{ ok: boolean }>(sql`select pg_try_advisory_xact_lock(${WORKSPACE_PURGE_LOCK_KEY}::bigint) as ok`);
    if (!lock?.ok) return "busy";
    // NO KEY UPDATE, so a foreign-key check on the workspace never waits for a batch.
    const due = await tx.execute(sql`select 1 from ${workspaces} where id = ${workspaceId} and purge_at <= now() for no key update skip locked`);
    if (due.length === 0) return "stopped";
    return (await tx.execute(statement)).count;
  });
}

type Step = { size: number; statement: SQL };

/** Runs one step until a batch is not full, adding to `purge.deleted`. Says why when it has to end before that. */
async function runStep(db: AppDb, purge: WorkspacePurge, step: Step, deadline: number): Promise<"busy" | "stopped" | null> {
  let rows: number;
  do {
    // Only after a row went, so every run gets further than the one before.
    if (purge.deleted > 0 && Date.now() >= deadline) return "stopped";
    const got = await purgeBatch(db, purge.workspaceId, step.statement);
    if (typeof got === "string") return got;
    rows = got;
    purge.deleted += rows;
  } while (rows === step.size);
  return null;
}

/** `except`: ids of workspaces to pass over. */
type PurgeOptions = { budgetMs?: number; batch?: number; except?: string[] };

/** One workspace whose date has passed, at most `budgetMs`. Null when there is none or another process has the lock. */
export async function purgeOneWorkspace(db: AppDb, opts: PurgeOptions = {}): Promise<WorkspacePurge | null> {
  const deadline = Date.now() + (opts.budgetMs ?? WORKSPACE_PURGE_BUDGET_MS);
  const [next] = await db.execute<{ id: string }>(sql`select id from ${workspaces} where purge_at <= now() and ${notInArray(workspaces.id, opts.except ?? [])} order by purge_at limit 1`);
  if (!next) return null;
  const purge: WorkspacePurge = { workspaceId: next.id, deleted: 0, done: false };
  const steps: Step[] = PURGE_ORDER.map(({ table, batch }) => {
    const size = opts.batch ?? batch;
    return { size, statement: deleteRows(table, next.id, size) };
  });
  steps.push({ size: Infinity, statement: deleteWorkspace(next.id) });
  try {
    for (const step of steps) {
      const ended = await runStep(db, purge, step, deadline);
      if (ended) return ended === "busy" && purge.deleted === 0 ? null : purge;
    }
  } catch (cause) {
    throw new WorkspacePurgeFailed(purge, cause);
  }
  return { ...purge, done: true };
}

async function tryPurge(db: AppDb | undefined, opts: PurgeOptions): Promise<{ purge: WorkspacePurge | null; err: unknown }> {
  try {
    return { purge: await purgeOneWorkspace(db ?? getDb(), opts), err: null };
  } catch (e) {
    if (e instanceof WorkspacePurgeFailed) return { purge: e.purge, err: e.cause ?? e };
    return { purge: null, err: e ?? new Error("workspace purge failed") };
  }
}

/** Past its date by more than this, a workspace should be long gone: a run each minute has failed, or got nowhere. */
const OVERDUE = sql`interval '2 hours'`;

// On globalThis, because /api/health is built as a separate bundle from the job (see tombstone-purge.ts).
const STATUS = Symbol.for("hourglass.workspacePurge");
const registry = globalThis as typeof globalThis & { [STATUS]?: number | null };

/** `overdue`: how many workspaces are still there hours after their date, as of the last run. Null: not known. */
export const workspacePurgeStatus = () => ({ overdue: registry[STATUS] ?? null });

type JobDeps = { write: (line: string) => void; app: AppInfo; db?: AppDb };

/**
 * Looks at what is left and not at how a run ended, so it also sees a purge that is cut off, held up by another or
 * never run. Writes a line when the count changes, not every minute. Never throws.
 */
async function checkOverdue({ write, app, db }: JobDeps): Promise<void> {
  const before = registry[STATUS];
  try {
    const late = await (db ?? getDb()).execute<{ id: string }>(sql`select id from ${workspaces} where purge_at <= now() - ${OVERDUE} order by purge_at`);
    registry[STATUS] = late.length;
    const [first] = late;
    if (first && late.length !== before) write(workspaceOverdueLine({ overdue: late.length, workspaceId: first.id, now: new Date(), app }));
  } catch {
    registry[STATUS] = null;
  }
}

/** One run of the job: removes what is due, then checks that nothing is left behind. Never throws: the tombstone purge shares its tick. */
export async function purgeDeleted(deps: JobDeps): Promise<void> {
  await purgeDue(deps);
  await checkOverdue(deps);
}

/** One due workspace and, each time one fails, the next, within one budget. Writes a line for each that lost rows or failed. */
async function purgeDue({ write, app, db }: JobDeps): Promise<void> {
  const deadline = Date.now() + WORKSPACE_PURGE_BUDGET_MS;
  const failed: string[] = [];
  do {
    const started = Date.now();
    const { purge, err } = await tryPurge(db, { budgetMs: deadline - started, except: failed });
    if (err !== null || purge?.deleted) {
      try {
        write(workspacePurgeLine({ purge, err, ms: Date.now() - started, now: new Date(), app }));
      } catch {
        // writing the line failed: the purge still goes on
      }
    }
    // With no workspace to pass over, the pick itself failed and would fail again.
    if (err === null || !purge) return;
    failed.push(purge.workspaceId);
  } while (Date.now() < deadline);
}
