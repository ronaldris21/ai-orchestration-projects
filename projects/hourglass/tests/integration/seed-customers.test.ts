import { randomBytes } from "node:crypto";
import { verifyPassword } from "better-auth/crypto";
import { eq, sql as dsql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { CUSTOMER_SEED, DEPLOY_SMOKE, PRODUCTION_SPECS, SMOKE_LOGIN_EMAIL } from "@/db/seed/customers";
import { classifySeedFailure, ensureWorkspaces, SeedError, type EnsureOptions } from "@/db/seed/ensure";
import { generateWorkspace } from "@/db/seed/generate";
import type { WorkspaceSpec } from "@/db/seed/types";
import { createMigratedThrowawayDb, type ThrowawayDb } from "../../scripts/lib/db";
import { digestProblems, rowDigests } from "../../scripts/lib/row-digest";

// A member without a login gets the KDF of a secret nobody holds: 14 of a full seed's 16 scrypt runs, one after another,
// and most of its time on a busy CPU. These tests are about which rows a seed writes, so those 14 are random bytes of the
// same shape. Shared persona and smoke passwords are hashed for real; seed.test.ts runs the real unusable hash.
vi.mock("@/db/seed/accounts", async (actual) => ({
  ...(await actual<typeof import("@/db/seed/accounts")>()),
  unusablePasswordHash: async () => `${randomBytes(16).toString("hex")}:${randomBytes(64).toString("hex")}`,
}));

const PASSWORDS = { persona: "persona-pass-123", smoke: "smoke-pass-12345" };
const NOW = new Date("2026-12-09T15:00:00Z");
const DAY = 86_400_000;
const opts = (specs: readonly WorkspaceSpec[], more: Partial<EnsureOptions> = {}): EnsureOptions => ({ specs, seed: CUSTOMER_SEED, now: NOW, passwords: PASSWORDS, ...more });
const spec = (key: string): WorkspaceSpec => {
  const s = PRODUCTION_SPECS.find((x) => x.key === key);
  if (!s) throw new Error(`no spec ${key}`);
  return s;
};

type Fixture = { tdb: ThrowawayDb; sql: postgres.Sql; db: ReturnType<typeof drizzle<typeof schema>> };
const open = async (): Promise<Fixture> => {
  const tdb = await createMigratedThrowawayDb("ci");
  const sql = postgres(tdb.url, { max: 4, onnotice: () => {} });
  return { tdb, sql, db: drizzle(sql, { schema }) };
};
const close = async (f: Fixture | undefined) => {
  await f?.sql.end();
  await f?.tdb.drop();
};

/** A foreign customer: a workspace named like ours with a random id, an owner on a real domain, and some rows. */
async function plantForeignNomad(f: Fixture, entryId?: string) {
  const owner = "foreign-owner-1";
  await f.db.insert(schema.user).values({ id: owner, name: "Foreign Owner", email: "nomad.freelancer.x@example.com" });
  const [ws] = await f.db.insert(schema.workspaces).values({ name: "Nomad Dev" }).returning({ id: schema.workspaces.id });
  const workspaceId = ws?.id ?? "";
  await f.db.insert(schema.workspaceMembers).values({ workspaceId, userId: owner, role: "owner" });
  const [client] = await f.db.insert(schema.clients).values({ workspaceId, name: "Their client" }).returning({ id: schema.clients.id });
  const [project] = await f.db.insert(schema.projects).values({ workspaceId, clientId: client?.id, name: "Their project", color: "#112233" }).returning({ id: schema.projects.id });
  const [tag] = await f.db.insert(schema.tags).values({ workspaceId, name: "theirs" }).returning({ id: schema.tags.id });
  const at = new Date("2026-12-01T10:00:00Z");
  const entries = await f.db
    .insert(schema.timeEntries)
    .values([
      { ...(entryId ? { id: entryId } : {}), workspaceId, userId: owner, projectId: project?.id, description: "real work", startedAt: at, endedAt: new Date(at.getTime() + 3600_000), durationSeconds: 3600 },
      { workspaceId, userId: owner, description: "more real work", startedAt: new Date(at.getTime() + 7200_000), endedAt: new Date(at.getTime() + 9000_000), durationSeconds: 1800 },
    ])
    .returning({ id: schema.timeEntries.id });
  await f.db.insert(schema.timeEntryTags).values({ timeEntryId: entries[0]?.id ?? "", tagId: tag?.id ?? "", workspaceId });
  return { workspaceId, owner };
}

describe("ensureWorkspaces on a database that holds foreign rows", () => {
  let f: Fixture;
  beforeAll(async () => {
    f = await open();
  });
  afterAll(() => close(f));

  it("creates every spec once, never touches a row that was there, and a later run writes nothing", async () => {
    const { workspaceId } = await plantForeignNomad(f);
    await f.db.insert(schema.user).values({ id: "squatter-id-1", name: "Squatter", email: "breaker@sandbox.hourglass.test" });
    const d0 = await rowDigests(f.sql);

    const r1 = await ensureWorkspaces(f.db, opts(PRODUCTION_SPECS));
    const d1 = await rowDigests(f.sql);
    expect(digestProblems(d0, d1, { mode: "superset", inserted: r1.inserted })).toEqual([]);
    expect(r1.outcomes.map((o) => [o.key, o.result])).toEqual(PRODUCTION_SPECS.map((s) => [s.key, s.key === "breaker-sandbox" ? "blocked" : "created"]));
    expect(r1.inserted["public.workspaces"]).toBe(11);

    const r2 = await ensureWorkspaces(f.db, opts(PRODUCTION_SPECS, { now: new Date(NOW.getTime() + DAY) }));
    expect(r2.outcomes.every((o) => o.result === "skipped" || o.key === "breaker-sandbox")).toBe(true);
    expect(r2.outcomes.find((o) => o.key === "breaker-sandbox")?.result).toBe("blocked");
    expect(digestProblems(d1, await rowDigests(f.sql), { mode: "equal" })).toEqual([]);

    const names = await f.sql<{ id: string; n: string }[]>`select id, name as n from workspaces where name = 'Nomad Dev' order by id`;
    expect(names).toHaveLength(2);
    const generated = generateWorkspace(spec("nomad-dev"), { seed: CUSTOMER_SEED, now: NOW }).workspace.id;
    expect(names.map((n) => n.id)).toContain(generated);
    expect(names.map((n) => n.id)).toContain(workspaceId);
    expect(await f.sql`select 1 from workspace_members where user_id = 'squatter-id-1'`).toHaveLength(0);
    expect(await f.sql`select 1 from workspaces w join workspace_members m on m.workspace_id = w.id where w.name = 'Breaker Sandbox'`).toHaveLength(0);

    const overlaps = await f.sql`select count(*)::int as n from time_entries a join time_entries b on a.user_id = b.user_id and a.id < b.id and a.started_at < b.ended_at and b.started_at < a.ended_at`;
    expect(overlaps[0]?.n).toBe(0);
  });

  it("gives persona logins the persona password and the smoke login only the smoke password", async () => {
    const hash = async (email: string) => (await f.sql<{ password: string }[]>`select a.password from account a join "user" u on u.id = a.user_id where u.email = ${email}`)[0]?.password ?? "";
    const ok = (email: string, password: string) => hash(email).then((h) => verifyPassword({ hash: h, password }));
    expect(await ok("owner@brightline.test", PASSWORDS.persona)).toBe(true);
    expect(await ok("power@sandbox.hourglass.test", PASSWORDS.persona)).toBe(true);
    expect(await ok("owner@brightline.test", PASSWORDS.smoke)).toBe(false);
    expect(await ok(SMOKE_LOGIN_EMAIL, PASSWORDS.smoke)).toBe(true);
    expect(await ok(SMOKE_LOGIN_EMAIL, PASSWORDS.persona)).toBe(false);
    expect(await ok("founder@kestrel.test", PASSWORDS.persona)).toBe(false);
  });

  it("wires entries to projects and tags", async () => {
    const [row] = await f.sql<{ n: number; withProject: number; tagged: number }[]>`
      select count(*)::int as n, count(project_id)::int as "withProject",
        (select count(distinct time_entry_id)::int from time_entry_tags t where t.workspace_id = e.workspace_id) as tagged
      from time_entries e join workspaces w on w.id = e.workspace_id
      where w.id = ${generateWorkspace(spec("brightline-studio"), { seed: CUSTOMER_SEED, now: NOW }).workspace.id} group by e.workspace_id`;
    expect(row?.withProject ?? 0).toBeGreaterThan((row?.n ?? 1) * 0.8);
    expect(row?.tagged ?? 0).toBeGreaterThan((row?.n ?? 1) * 0.55);
  });

  it("the digest check catches a writer that updates one existing row (red proof)", async () => {
    const before = await rowDigests(f.sql);
    await f.sql`update "user" set timezone = 'Asia/Tokyo' where id = 'squatter-id-1'`;
    expect(digestProblems(before, await rowDigests(f.sql), { mode: "superset" })).toEqual(["public.user: 1 existing row changed or removed"]);
    await f.sql`update "user" set timezone = 'UTC' where id = 'squatter-id-1'`;
  });
});

describe("row ids", () => {
  let a: Fixture;
  let b: Fixture;
  beforeAll(async () => {
    [a, b] = await Promise.all([open(), open()]);
  });
  afterAll(async () => {
    await Promise.all([close(a), close(b)]);
  });

  it("a foreign entry that holds the predictable first entry id of Breaker Sandbox does not break the seed (red: constant rowIdSeed)", async () => {
    const predictable = generateWorkspace(spec("breaker-sandbox"), { seed: CUSTOMER_SEED, now: NOW }).entries[0]?.id ?? "";
    expect(predictable).toMatch(/^[0-9a-f-]{36}$/);
    await plantForeignNomad(a, predictable);
    const before = await rowDigests(a.sql);
    const r = await ensureWorkspaces(a.db, opts([spec("breaker-sandbox")]));
    expect(r.outcomes).toMatchObject([{ key: "breaker-sandbox", result: "created" }]);
    expect(digestProblems(before, await rowDigests(a.sql), { mode: "superset", inserted: r.inserted })).toEqual([]);
  });

  it("two databases get equal workspace and user ids and disjoint client, project, tag and entry ids (red: any constant rowIdSeed)", async () => {
    const run = async (f: Fixture) => {
      await ensureWorkspaces(f.db, opts([spec("sandbox-alpha"), spec("studio-twin")]));
      const one = async (t: string) => new Set((await f.sql.unsafe<{ id: string }[]>(`select id from ${t}`)).map((r) => r.id));
      return {
        ownership: await f.sql`select id from workspaces where name in ('Sandbox Alpha', 'Studio Twin') order by id`.then((r) => r.map((x) => x.id)),
        users: await f.sql`select m.user_id as id from workspace_members m join workspaces w on w.id = m.workspace_id where w.name in ('Sandbox Alpha', 'Studio Twin') order by 1`.then((r) => r.map((x) => x.id)),
        rows: [await one("clients"), await one("projects"), await one("tags"), await one("time_entries")],
      };
    };
    const [x, y] = [await run(a), await run(b)];
    expect(x.ownership).toEqual(y.ownership);
    expect(x.users).toEqual(y.users);
    for (let i = 0; i < 4; i++) expect([...(x.rows[i] ?? [])].filter((id) => y.rows[i]?.has(id))).toEqual([]);
  });
});

describe("failures", () => {
  let f: Fixture;
  beforeAll(async () => {
    f = await open();
  });
  afterAll(() => close(f));

  it("an account row that collides after the pre-check surfaces as a SeedError with no driver text, and the failing workspace is absent (red: raw rethrow)", async () => {
    const twin = generateWorkspace(spec("studio-twin"), { seed: CUSTOMER_SEED, now: NOW });
    await f.db.insert(schema.user).values({ id: "squat-x-id", name: "Squat", email: "squat-x@example.com" });
    await f.db.insert(schema.account).values({ id: `${twin.users[0]?.id}:credential`, accountId: "squat-x-id", providerId: "credential", userId: "squat-x-id", password: "planted-hash" });
    const failure = await ensureWorkspaces(f.db, opts(PRODUCTION_SPECS)).then(() => null, (e: unknown) => e);
    expect(failure).toBeInstanceOf(SeedError);
    const message = (failure as Error).message;
    expect(message).toMatch(/^seed failed in studio-twin: 23505 account_pkey on account$/);
    expect(message).not.toMatch(/Failed query|params|[0-9a-f]{64,}|squat-x|[0-9a-f]{32}:[0-9a-f]{64,}|planted-hash/);
    const workspaces = (await f.sql<{ name: string }[]>`select name from workspaces order by name`).map((w) => w.name);
    expect(workspaces).toEqual(["Brightline Studio", "Kestrel Accounting", "Nomad Dev"]);
    expect(await f.sql`select 1 from "user" where email = 'agency-owner@sandbox.hourglass.test'`).toHaveLength(0);
    expect(await f.sql`select 1 from time_entries e join workspaces w on w.id = e.workspace_id where w.name = 'Brightline Studio'`).not.toHaveLength(0);
  });

  it("is atomic: a failure after the accounts, workspace, clients and projects were inserted leaves nothing of that workspace", async () => {
    const g = await open();
    try {
      await g.sql.unsafe(`create function boom() returns trigger language plpgsql as $$ begin raise exception 'tag boom'; end $$`);
      await g.sql.unsafe(`create trigger boom before insert on tags for each row when (new.name = 'Boom') execute function boom()`);
      const alpha = spec("sandbox-alpha");
      const bad: WorkspaceSpec = { ...alpha, key: "boom-co", name: "Boom Co", members: alpha.members.map((m) => ({ ...m, email: "boom@sandbox.hourglass.test" })), tags: [{ key: "boom", name: "Boom" }] };
      const failure = await ensureWorkspaces(g.db, opts([spec("sandbox-beta"), bad, spec("newcomer")])).then(() => null, (e: unknown) => e);
      expect(failure).toBeInstanceOf(SeedError);
      expect((failure as Error).message).toMatch(/^seed failed in boom-co: P0001 unknown on unknown$/);
      expect((await g.sql<{ name: string }[]>`select name from workspaces`).map((w) => w.name)).toEqual(["Sandbox Beta"]);
      expect(await g.sql`select 1 from "user" where email = 'boom@sandbox.hourglass.test'`).toHaveLength(0);
      expect(await g.sql`select 1 from clients c join workspaces w on w.id = c.workspace_id where w.name = 'Boom Co'`).toHaveLength(0);
    } finally {
      await close(g);
    }
  });

  it("classifies the real unique violation of a concurrently inserted email as blocked", async () => {
    await f.sql`insert into "user" (id, name, email) values ('dup-1', 'Dup', 'dup@example.com')`;
    const err = await f.db.transaction((tx) => tx.insert(schema.user).values({ id: "dup-2", name: "Dup", email: "dup@example.com" })).then(() => null, (e: unknown) => e);
    expect(err).not.toBeNull();
    expect(classifySeedFailure(err)).toBe("blocked");
  });

  it("stops before the next workspace when the signal is aborted, and calls onCommitted after each commit", async () => {
    const g = await open();
    try {
      const ctl = new AbortController();
      const committed: string[] = [];
      const failure = await ensureWorkspaces(g.db, opts([spec("sandbox-alpha"), spec("sandbox-beta")], { signal: ctl.signal, onCommitted: async (key) => { committed.push(key); ctl.abort(); } })).then(() => null, (e: unknown) => e);
      expect(failure).toBeInstanceOf(SeedError);
      expect((failure as Error).message).toBe("seed stopped before sandbox-beta");
      expect(committed).toEqual(["sandbox-alpha"]);
      expect((await g.sql<{ name: string }[]>`select name from workspaces`).map((w) => w.name)).toEqual(["Sandbox Alpha"]);
    } finally {
      await close(g);
    }
  });

  it("two seeds started together serialize (writeAll under the same lock)", async () => {
    const g = await open();
    try {
      const [x, y] = await Promise.all([ensureWorkspaces(g.db, opts([spec("sandbox-alpha")])), ensureWorkspaces(g.db, opts([spec("sandbox-alpha")]))]);
      expect([x.outcomes[0]?.result, y.outcomes[0]?.result].sort()).toEqual(["created", "skipped"]);
      expect(await g.sql`select 1 from workspaces`).toHaveLength(1);
    } finally {
      await close(g);
    }
  });

  it("the Deploy Smoke owner has a login only through the smoke secret and no data", async () => {
    const g = await open();
    try {
      await ensureWorkspaces(g.db, opts([DEPLOY_SMOKE]));
      const [ws] = await g.db.select().from(schema.workspaces).where(eq(schema.workspaces.name, "Deploy Smoke"));
      expect(ws).toBeDefined();
      expect(await g.sql`select 1 from time_entries`).toHaveLength(0);
      expect((await g.db.execute(dsql`select count(*)::int as n from workspace_members`))[0]?.n).toBe(1);
    } finally {
      await close(g);
    }
  });
});
