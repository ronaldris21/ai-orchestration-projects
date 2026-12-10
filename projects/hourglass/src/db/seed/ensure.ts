// Insert-only seeding of whole workspaces. A workspace is skipped when its generated id exists, blocked when one of
// its login emails or user ids is already taken, and created in one transaction otherwise. Nothing here updates,
// deletes or truncates, and nothing it throws carries driver text, parameters, hashes or emails.
import { randomBytes } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { user, workspaces } from "@/db/schema";
import type { Db } from "@/server/workspaces";
import { hashPassword, unusablePasswordHash } from "./accounts";
import { generateWorkspace, validateSeedSpecs } from "./generate";
import { withSeedLock } from "./lock";
import type { GeneratedWorkspace, WorkspaceSpec } from "./types";
import { writeWorkspace, type Inserted } from "./write";

export type Decision = { kind: "skip" } | { kind: "blocked"; reason: string } | { kind: "create" };
export type Found = { workspaceExists: boolean; takenEmails: ReadonlySet<string>; takenUserIds: ReadonlySet<string> };

export function decideWorkspace(found: Found): Decision {
  if (found.workspaceExists) return { kind: "skip" };
  if (found.takenEmails.size > 0 || found.takenUserIds.size > 0) {
    return { kind: "blocked", reason: `${found.takenEmails.size} login email(s) and ${found.takenUserIds.size} user id(s) already exist` };
  }
  return { kind: "create" };
}

export type WorkspaceOutcome = { key: string; result: "created" | "skipped" | "blocked"; reason?: string; inserted: Inserted };
export type EnsureResult = { outcomes: WorkspaceOutcome[]; inserted: Record<string, number> };
export type EnsureOptions = {
  specs: readonly WorkspaceSpec[];
  seed: string;
  now: Date;
  passwords: { persona: string; smoke: string };
  signal?: AbortSignal;
  log?: (line: string) => void;
  onCommitted?: (key: string) => Promise<void>;
};

export class SeedError extends Error {
  override name = "SeedError";
}

const IDENT = /^[A-Za-z0-9_]{1,63}$/;
const SQLSTATE = /^[0-9A-Z]{5}$/;
const UNKNOWN = "unknown";
type Failure = { sqlstate: string; constraint: string; table: string };

function pgFields(err: unknown): Record<string, unknown> | null {
  for (let e = err, depth = 0; e instanceof Error && depth < 4; e = e.cause, depth++) {
    if ("code" in e && typeof e.code === "string" && SQLSTATE.test(e.code)) return e as unknown as Record<string, unknown>;
  }
  return null;
}

const safe = (v: unknown, pattern: RegExp): string => (typeof v === "string" && pattern.test(v) ? v : UNKNOWN);

/** Reduces any failure to the three facts that are safe to print. A duplicate login email is `blocked`: someone else holds it. */
export function classifySeedFailure(err: unknown): "blocked" | Failure {
  const pg = pgFields(err);
  const constraint = safe(pg?.constraint_name, IDENT);
  if (pg?.code === "23505" && constraint === "user_email_unique") return "blocked";
  return { sqlstate: safe(pg?.code, SQLSTATE), constraint, table: safe(pg?.table_name, IDENT) };
}

const failure = (key: string, err: unknown): SeedError => {
  const c = classifySeedFailure(err);
  const f: Failure = c === "blocked" ? { sqlstate: "23505", constraint: "user_email_unique", table: "user" } : c;
  return new SeedError(`seed failed in ${key}: ${f.sqlstate} ${f.constraint} on ${f.table}`);
};

async function lookup(db: Db, gen: GeneratedWorkspace): Promise<Found> {
  const emails = gen.users.map((u) => u.email);
  const ids = gen.users.map((u) => u.id);
  const [ws, byEmail, byId] = await Promise.all([
    db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, gen.workspace.id)),
    db.select({ email: user.email }).from(user).where(inArray(user.email, emails)),
    db.select({ id: user.id }).from(user).where(inArray(user.id, ids)),
  ]);
  return { workspaceExists: ws.length > 0, takenEmails: new Set(byEmail.map((r) => r.email)), takenUserIds: new Set(byId.map((r) => r.id)) };
}

/** Hashes each shared password once per run; members without a login get an unusable hash of their own. */
function hasher(passwords: EnsureOptions["passwords"]) {
  const shared: Partial<Record<"persona" | "smoke", Promise<string>>> = {};
  const once = (k: "persona" | "smoke") => (shared[k] ??= hashPassword(passwords[k]));
  return async (spec: WorkspaceSpec, gen: GeneratedWorkspace): Promise<Map<string, string>> => {
    const hashes = new Map<string, string>();
    for (const [i, u] of gen.users.entries()) {
      const key = spec.members[i]?.passwordKey ?? "persona";
      hashes.set(u.id, u.hasLogin ? await once(key) : await unusablePasswordHash());
    }
    return hashes;
  };
}

function total(outcomes: readonly WorkspaceOutcome[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const o of outcomes) for (const [table, n] of Object.entries(o.inserted)) out[`public.${table}`] = (out[`public.${table}`] ?? 0) + n;
  return out;
}

type Seeder = { db: Db; o: EnsureOptions; hashesFor: ReturnType<typeof hasher> };

async function createOne({ db, o, hashesFor }: Seeder, spec: WorkspaceSpec, gen: GeneratedWorkspace): Promise<WorkspaceOutcome> {
  const hashes = await hashesFor(spec, gen);
  try {
    const inserted = await db.transaction(async (tx) => {
      await tx.execute(sql`set local lock_timeout = '5s'`);
      return writeWorkspace(tx, gen, hashes);
    });
    return { key: spec.key, result: "created", inserted };
  } catch (err) {
    if (classifySeedFailure(err) !== "blocked") throw failure(spec.key, err);
    const reason = "a login email was taken while it was being written";
    o.log?.(`WARN ${spec.key} blocked: ${reason}`);
    return { key: spec.key, result: "blocked", reason, inserted: {} };
  }
}

async function seedOne(s: Seeder, spec: WorkspaceSpec): Promise<WorkspaceOutcome> {
  const { db, o } = s;
  if (o.signal?.aborted) throw new SeedError(`seed stopped before ${spec.key}`);
  const gen = generateWorkspace(spec, { seed: o.seed, now: o.now, rowIdSeed: randomBytes(16).toString("hex") });
  const decision = decideWorkspace(await lookup(db, gen));
  if (decision.kind === "skip") return { key: spec.key, result: "skipped", inserted: {} };
  if (decision.kind === "blocked") {
    o.log?.(`WARN ${spec.key} blocked: ${decision.reason}`);
    return { key: spec.key, result: "blocked", reason: decision.reason, inserted: {} };
  }
  const outcome = await createOne(s, spec, gen);
  if (outcome.result === "created") {
    try {
      await o.onCommitted?.(spec.key);
    } catch {
      throw new SeedError(`seed failed in ${spec.key}: after-commit step failed`);
    }
  }
  return outcome;
}

/** Throws a SeedError when the specs are invalid, before anything is written (or truncated). */
export function assertValidSpecs(specs: readonly WorkspaceSpec[], log?: (line: string) => void): void {
  const problems = validateSeedSpecs(specs);
  if (problems.length === 0) return;
  for (const p of problems) log?.(p);
  throw new SeedError(`seed failed: ${problems.length} invalid spec problem(s)`);
}

/** Everything `ensureWorkspaces` does, without the lock: for a caller that already holds `withSeedLock`. */
export async function writeAll(db: Db, o: EnsureOptions): Promise<EnsureResult> {
  assertValidSpecs(o.specs, o.log);
  const seeder: Seeder = { db, o, hashesFor: hasher(o.passwords) };
  const outcomes: WorkspaceOutcome[] = [];
  for (const spec of o.specs) outcomes.push(await seedOne(seeder, spec));
  return { outcomes, inserted: total(outcomes) };
}

/** Seeds the specs under the database-wide seed lock. */
export async function ensureWorkspaces(db: Db, o: EnsureOptions): Promise<EnsureResult> {
  try {
    return await withSeedLock(db, () => writeAll(db, o));
  } catch (err) {
    throw err instanceof SeedError ? err : failure("setup", err);
  }
}

export function seedSummary(r: EnsureResult): string {
  const part = (result: WorkspaceOutcome["result"]) => {
    const keys = r.outcomes.filter((o) => o.result === result).map((o) => o.key);
    return keys.length > 0 ? `${keys.length} ${result} (${keys.join(", ")})` : null;
  };
  return `seed: ${(["created", "skipped", "blocked"] as const).map(part).filter(Boolean).join(", ")}`;
}
