import { spawn, spawnSync } from "node:child_process";
import { verifyPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { DEMO_CO, DEMO_LOGIN_EMAIL, CUSTOMER_SPECS, generateWorkspace, generateWorkspaces, summarize } from "@/db/seed";
import { CUSTOMER_SEED, DEV_SPECS, PRODUCTION_SPECS } from "@/db/seed/customers";
import { seedDatabase } from "@/db/seed/run";
import { createMigratedThrowawayDb, type ThrowawayDb } from "../../scripts/lib/db";
import { createDevServerDb, type DevServerDb } from "./helpers/dev-server-db";
import { PROJECT_ROOT } from "../../scripts/lib/env";
import { digestProblems, rowDigests } from "../../scripts/lib/row-digest";

const PASSWORD = "seed-test-password-1";
const NOW = new Date("2026-12-04T15:30:00Z");
const OPTS = { seed: "dev", now: NOW } as const;

// The reset path only runs against the development server, so these tests use their own database there. The testing
// server's throwaway database is what the refusal tests point the seed at.
let devDb: DevServerDb;
let testingDb: ThrowawayDb;
let sql: postgres.Sql;
let db: ReturnType<typeof drizzle<typeof schema>>;
let testingSql: postgres.Sql;
let testingDrizzle: ReturnType<typeof drizzle<typeof schema>>;

beforeAll(async () => {
  [devDb, testingDb] = await Promise.all([createDevServerDb(), createMigratedThrowawayDb("ci")]);
  sql = postgres(devDb.url, { max: 4, onnotice: () => {} });
  db = drizzle(sql, { schema });
  testingSql = postgres(testingDb.url, { max: 2, onnotice: () => {} });
  testingDrizzle = drizzle(testingSql, { schema });
});
afterAll(async () => {
  await Promise.all([sql?.end(), testingSql?.end()]);
  await Promise.all([devDb?.drop(), testingDb?.drop()]);
});

async function counts() {
  const n = async (table: string) => (await sql.unsafe<{ n: number }[]>(`select count(*)::int as n from "${table}"`))[0]?.n ?? 0;
  return {
    users: await n("user"),
    credentials: (await sql<{ n: number }[]>`select count(*)::int as n from account where provider_id = 'credential'`)[0]?.n ?? 0,
    workspaces: await n("workspaces"),
    members: await n("workspace_members"),
    clients: await n("clients"),
    projects: await n("projects"),
    tags: await n("tags"),
    entries: await n("time_entries"),
  };
}

/** Everything about the entries except their ids (random per run by design), in a stable order. */
async function fingerprint() {
  return sql`
    select u.email, w.name as workspace, e.description, e.started_at, e.ended_at, e.duration_seconds, e.billable
    from time_entries e join "user" u on u.id = e.user_id join workspaces w on w.id = e.workspace_id
    order by u.email, e.started_at`;
}

describe("db:seed logic on a throwaway database", () => {
  it("writes the Demo Co workspace with the expected row counts and a login that verifies", async () => {
    const summary = await seedDatabase(db, { specs: [DEMO_CO], password: PASSWORD, reset: true, ...OPTS });
    const expected = summarize(generateWorkspaces([DEMO_CO], OPTS));

    expect(summary).toMatchObject({ workspaces: 1, users: 6, members: 6, clients: 4, projects: 10, tags: 6, entries: expected.entries });
    expect(expected.entries).toBeGreaterThan(500);
    expect(summary.totalHours).toBe(expected.totalHours);
    expect(await counts()).toEqual({ users: 6, credentials: 6, workspaces: 1, members: 6, clients: 4, projects: 10, tags: 6, entries: expected.entries });

    const [ws] = await db.select().from(schema.workspaces);
    expect(ws?.name).toBe("Demo Co");
    const members = await db.select({ email: schema.user.email, role: schema.workspaceMembers.role, tz: schema.user.timezone })
      .from(schema.workspaceMembers)
      .innerJoin(schema.user, eq(schema.user.id, schema.workspaceMembers.userId));
    expect(members.filter((m) => m.role === "owner").map((m) => m.email)).toEqual([DEMO_LOGIN_EMAIL]);
    expect(members.find((m) => m.email === "mei@demo.hourglass.test")?.tz).toBe("Pacific/Auckland");
  });

  it("creates users the way better-auth expects: a credential account whose hash better-auth verifies", async () => {
    const [account] = await db
      .select({ providerId: schema.account.providerId, accountId: schema.account.accountId, userId: schema.account.userId, password: schema.account.password })
      .from(schema.account)
      .innerJoin(schema.user, eq(schema.user.id, schema.account.userId))
      .where(eq(schema.user.email, DEMO_LOGIN_EMAIL));
    expect(account?.providerId).toBe("credential");
    expect(account?.accountId).toBe(account?.userId);
    expect(account?.password).toBeTruthy();
    expect(account?.password).not.toContain(PASSWORD);
    expect(await verifyPassword({ hash: account?.password ?? "", password: PASSWORD })).toBe(true);
    expect(await verifyPassword({ hash: account?.password ?? "", password: `${PASSWORD}x` })).toBe(false);
  });

  it("every entry is consistent with the table's checks and no user's entries overlap", async () => {
    const bad = await sql`select count(*)::int as n from time_entries where duration_seconds <> extract(epoch from (ended_at - started_at)) or ended_at is null`;
    expect(bad[0]?.n).toBe(0);
    const overlaps = await sql`
      select count(*)::int as n from time_entries a join time_entries b
        on a.user_id = b.user_id and a.id < b.id and a.started_at < b.ended_at and b.started_at < a.ended_at`;
    expect(overlaps[0]?.n).toBe(0);
    const future = await sql`select count(*)::int as n from time_entries where ended_at > ${NOW.toISOString()}::timestamptz`;
    expect(future[0]?.n).toBe(0);
  });

  it("running it twice leaves the same end state (it resets first)", async () => {
    const before = { counts: await counts(), rows: await fingerprint() };
    await seedDatabase(db, { specs: [DEMO_CO], password: PASSWORD, reset: true, ...OPTS });
    expect(await counts()).toEqual(before.counts);
    expect(await fingerprint()).toEqual(before.rows);
  });

  it("reset removes rows that are not part of the seed", async () => {
    await db.insert(schema.user).values({ id: "stray", name: "Stray", email: "stray@example.test" });
    await seedDatabase(db, { specs: [DEMO_CO], password: PASSWORD, reset: true, ...OPTS });
    expect((await counts()).users).toBe(6);
    expect(await sql`select 1 from "user" where id = 'stray'`).toHaveLength(0);
  });

  it("loads the customers too: persona logins verify, people without a login cannot sign in with the persona password", async () => {
    await seedDatabase(db, { specs: [DEMO_CO, ...CUSTOMER_SPECS], password: PASSWORD, reset: true, ...OPTS });
    const c = await counts();
    expect(c).toMatchObject({ workspaces: 4, users: 6 + 5 + 1 + 4 });
    const hash = async (email: string) =>
      (await sql<{ password: string }[]>`select a.password from account a join "user" u on u.id = a.user_id where u.email = ${email}`)[0]?.password;
    for (const email of ["owner@brightline.test", "requester@brightline.test", "dev@nomad.test", "admin@kestrel.test"]) {
      expect(await verifyPassword({ hash: (await hash(email)) ?? "", password: PASSWORD }), email).toBe(true);
    }
    for (const email of ["mia@brightline.test", "founder@kestrel.test"]) {
      const h = await hash(email);
      expect(h, email).toBeTruthy();
      expect(await verifyPassword({ hash: h ?? "", password: PASSWORD }), email).toBe(false);
    }
    const roles = await sql<{ name: string; email: string; role: string }[]>`
      select w.name, u.email, m.role from workspace_members m join workspaces w on w.id = m.workspace_id join "user" u on u.id = m.user_id
      where u.email in ('owner@brightline.test', 'requester@brightline.test', 'dev@nomad.test', 'admin@kestrel.test', 'founder@kestrel.test')`;
    expect(Object.fromEntries(roles.map((r) => [r.email, `${r.name}/${r.role}`]))).toEqual({
      "owner@brightline.test": "Brightline Studio/owner",
      "requester@brightline.test": "Brightline Studio/member",
      "dev@nomad.test": "Nomad Dev/owner",
      "admin@kestrel.test": "Kestrel Accounting/admin",
      "founder@kestrel.test": "Kestrel Accounting/owner",
    });
  });

  it("writes Demo Co's rates and none for the customers", async () => {
    await seedDatabase(db, { specs: [DEMO_CO, ...CUSTOMER_SPECS], password: PASSWORD, reset: true, ...OPTS });
    const rows = await sql`
      select w.name as workspace, p.name as project, u.email, r.currency, r.rate_minor as minor, to_char(r.effective_from at time zone 'UTC', 'YYYY-MM-DD HH24:MI') as "from"
      from billable_rates r join workspaces w on w.id = r.workspace_id
        left join projects p on p.id = r.project_id left join "user" u on u.id = r.user_id
      order by p.name nulls first, u.email nulls first, r.effective_from`;
    const rate = (project: string | null, email: string | null, minor: number, from = "2000-01-01 00:00") => ({ workspace: "Demo Co", project, email, currency: "USD", minor, from });
    expect(rows).toEqual([
      rate(null, null, 7500),
      rate(null, "priya@demo.hourglass.test", 9500),
      rate("Support retainer", null, 9000),
      rate("Website redesign", null, 11_000),
      rate("Website redesign", null, 12_000, "2026-11-05 05:00"),
    ]);
  });

  it("loads Demo Co plus the 12 production specs under their generated ids, with entries tied to projects and tags", async () => {
    await seedDatabase(db, { specs: DEV_SPECS, password: PASSWORD, smokePassword: "smoke-test-password-1", reset: true, seed: CUSTOMER_SEED, now: NOW });
    expect((await counts()).workspaces).toBe(13);
    for (const spec of PRODUCTION_SPECS) {
      const gen = generateWorkspace(spec, { seed: CUSTOMER_SEED, now: NOW });
      const [row] = await sql<{ n: number }[]>`select count(*)::int as n from workspaces where id = ${gen.workspace.id} and name = ${spec.name}`;
      expect(row?.n, spec.key).toBe(1);
      const members = await sql<{ id: string }[]>`select user_id as id from workspace_members where workspace_id = ${gen.workspace.id} order by user_id`;
      expect(members.map((m) => m.id), spec.key).toEqual(gen.users.map((u) => u.id).sort());
    }
    for (const key of ["brightline-studio", "nomad-dev", "kestrel-accounting", "power-user-sandbox"]) {
      const spec = PRODUCTION_SPECS.find((x) => x.key === key);
      const id = generateWorkspace(spec ?? DEMO_CO, { seed: CUSTOMER_SEED, now: NOW }).workspace.id;
      const [r] = await sql<{ n: number; withProject: number; tagged: number }[]>`
        select count(*)::int as n, count(project_id)::int as "withProject",
          (select count(distinct time_entry_id)::int from time_entry_tags where workspace_id = ${id}) as tagged
        from time_entries where workspace_id = ${id}`;
      expect((r?.withProject ?? 0) / (r?.n ?? 1), key).toBeGreaterThan(0.8);
      expect((r?.withProject ?? 0) / (r?.n ?? 1), key).toBeLessThan(0.9);
      expect((r?.tagged ?? 0) / (r?.n ?? 1), key).toBeGreaterThan(0.55);
      expect((r?.tagged ?? 0) / (r?.n ?? 1), key).toBeLessThan(0.65);
    }
  });

  it("an invalid spec set is refused before anything is truncated", async () => {
    await seedDatabase(db, { specs: [DEMO_CO], password: PASSWORD, reset: true, ...OPTS });
    const before = await counts();
    await expect(seedDatabase(db, { specs: [DEMO_CO, DEMO_CO], password: PASSWORD, reset: true, ...OPTS })).rejects.toThrow(/invalid spec/);
    expect(await counts()).toEqual(before);
  });

  it("without reset, a login email that another account holds is an error, not a silent skip", async () => {
    await seedDatabase(db, { specs: [DEMO_CO], password: PASSWORD, reset: true, ...OPTS });
    const [first] = DEMO_CO.members;
    const clash = { ...DEMO_CO, key: "clash-co", name: "Clash Co", members: [{ ...DEMO_CO.members[0], email: first?.email ?? "" }] };
    const before = await counts();
    await expect(seedDatabase(db, { specs: [clash], password: PASSWORD, reset: false, ...OPTS })).rejects.toThrow(/seed blocked.*clash-co/);
    expect(await counts()).toEqual(before);
  });

  it("without reset it adds a workspace and leaves everything else alone", async () => {
    await seedDatabase(db, { specs: [DEMO_CO], password: PASSWORD, reset: true, ...OPTS });
    const before = await counts();
    const extra = { ...DEMO_CO, key: "extra-co", name: "Extra Co", weeks: 1, members: [{ key: "x", name: "X", email: "x@extra.test", role: "owner" as const, timeZone: "UTC" }] };
    await seedDatabase(db, { specs: [extra], password: PASSWORD, reset: false, ...OPTS });
    const after = await counts();
    expect(after.workspaces).toBe(before.workspaces + 1);
    expect(after.users).toBe(before.users + 1);
    expect(after.clients).toBe(before.clients + DEMO_CO.clients.length);
  });
});

describe("seedDatabase refuses to reset any database but the development one", () => {
  const canary = async () => {
    await testingDrizzle.insert(schema.user).values({ id: "canary", name: "Canary", email: "canary@example.test" }).onConflictDoNothing();
  };
  const canaryCount = async () => (await testingSql`select count(*)::int as n from "user" where id = 'canary'`)[0]?.n;

  it("rejects reset: true on the testing server and leaves its rows alone", async () => {
    await canary();
    await expect(seedDatabase(testingDrizzle, { specs: [DEMO_CO], password: PASSWORD, reset: true, ...OPTS })).rejects.toThrow(/port 54322/);
    expect(await canaryCount()).toBe(1);
    expect((await testingSql`select count(*)::int as n from workspaces`)[0]?.n).toBe(0);
  });

  it.each([
    ["?port=", (url: string) => `${url}?port=54322`],
    ["?host=", (url: string) => `${url}?host=elsewhere.invalid`],
  ])("rejects a client built with %s even when the URL looks like development", async (_, withQuery) => {
    await canary();
    const sneaky = postgres(withQuery(devDb.url), { max: 1, onnotice: () => {} });
    try {
      await expect(seedDatabase(drizzle(sneaky, { schema }), { specs: [DEMO_CO], password: PASSWORD, reset: true, ...OPTS })).rejects.toThrow();
      expect(await canaryCount()).toBe(1);
    } finally {
      await sneaky.end();
    }
  });

  it("adds rows without reset to a throwaway database on the testing server (what the e2e fixture does)", async () => {
    const extra = { ...DEMO_CO, key: "extra-co", name: "Extra Co", weeks: 1, members: [{ key: "x", name: "X", email: "x@extra.test", role: "owner" as const, timeZone: "UTC" }] };
    try {
      await testingSql`truncate table "user" cascade`;
      const summary = await seedDatabase(testingDrizzle, { specs: [extra], password: PASSWORD, reset: false, ...OPTS });
      expect(summary).toMatchObject({ workspaces: 1, users: 1, clients: 4 });
    } finally {
      await testingSql`truncate table "user" cascade`;
    }
  });

  it.each([
    ["a port that is not the development or testing one", "postgres://app:x@localhost:1/ci_1796580869223_6e89af", /port 1,/],
    ["the testing server's main database", "postgres://app:x@localhost:54322/hourglass_test", /throwaway/],
    ["a rehearsal copy", "postgres://app:x@localhost:54322/rehearsal_1796580869223_6e89af", /throwaway/],
    ["a database on another machine", "postgres://app:x@db.example.invalid:54322/ci_1796580869223_6e89af", /local/],
  ])("rejects reset: false aimed at %s before connecting", async (_, url, why) => {
    const aimed = postgres(url, { max: 1, onnotice: () => {}, connect_timeout: 1 });
    try {
      await expect(seedDatabase(drizzle(aimed, { schema }), { specs: [DEMO_CO], password: PASSWORD, reset: false, ...OPTS })).rejects.toThrow(why);
    } finally {
      await aimed.end();
    }
  });

  it("two seeds started together serialize instead of interleaving", async () => {
    const run = () => seedDatabase(db, { specs: [DEMO_CO], password: PASSWORD, reset: true, ...OPTS });
    const [a, b] = await Promise.all([run(), run()]);
    expect(a).toEqual(b);
    expect(await counts()).toMatchObject({ workspaces: 1, users: 6, clients: 4 });
  });
});

describe("pnpm db:seed:customers (add-only CLI) on a database of its own on the development server", () => {
  const PASSWORDS = { PERSONA_PASSWORD: "cli-persona-pass-1", SMOKE_PASSWORD: "cli-smoke-pass-12" };
  const cli = (args: string[], env: Record<string, string>) =>
    new Promise<{ status: number | null; out: string }>((resolve) => {
      const child = spawn("pnpm", ["exec", "tsx", "scripts/seed.ts", ...args], {
        cwd: PROJECT_ROOT,
        env: { NODE_ENV: "test", PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", APP_ENV: "development", DATABASE_URL: devDb.url, ...PASSWORDS, ...env },
      });
      let out = "";
      child.stdout.on("data", (d: Buffer) => (out += d.toString()));
      child.stderr.on("data", (d: Buffer) => (out += d.toString()));
      child.on("close", (status) => resolve({ status, out }));
    });

  it("adds the 12 workspaces once; running it again changes no row; no password is printed", async () => {
    await sql`truncate table "user", workspaces cascade`;
    const first = await cli(["--customers"], {});
    expect(first.status, first.out).toBe(0);
    expect(first.out).not.toMatch(/cli-persona-pass-1|cli-smoke-pass-12/);
    const d1 = await rowDigests(sql);
    expect((await counts()).workspaces).toBe(12);
    const second = await cli(["--customers"], {});
    expect(second.status, second.out).toBe(0);
    expect(digestProblems(d1, await rowDigests(sql), { mode: "equal" })).toEqual([]);
  }, 120_000);

  it("db:seed and db:seed:customers started together serialize: both succeed and the end state is one set of 13", async () => {
    const [a, b] = await Promise.all([cli([], {}), cli(["--customers"], {})]);
    expect(a.status, a.out).toBe(0);
    expect(b.status, b.out).toBe(0);
    expect((await counts()).workspaces).toBe(13);
    expect((await sql`select name from workspaces group by name having count(*) > 1`)).toHaveLength(0);
  }, 180_000);
});

describe("pnpm db:seed refuses anything but development", () => {
  const run = (env: Record<string, string>, args: string[] = []) =>
    spawnSync("pnpm", ["exec", "tsx", "scripts/seed.ts", ...args], {
      cwd: PROJECT_ROOT,
      encoding: "utf8",
      env: { NODE_ENV: "test", PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...env },
      timeout: 60_000,
    });

  it("exits non-zero for APP_ENV=production before reading any database", () => {
    const r = run({ APP_ENV: "production", DATABASE_URL: "postgres://x:pw-prod-1@localhost:1/db" });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/APP_ENV=development/);
    expect(r.stderr + r.stdout).not.toContain("pw-prod-1");
  });

  it("exits non-zero for a URL on another port even with APP_ENV=development", () => {
    const r = run({ APP_ENV: "development", DATABASE_URL: "postgres://x:pw-prod-2@localhost:1/db", PERSONA_PASSWORD: "unused-password-1" });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/port 1,/);
    expect(r.stderr + r.stdout).not.toContain("pw-prod-2");
  });

  it("exits non-zero when APP_ENV is unset, even with a development URL", () => {
    const r = run({ DATABASE_URL: "postgres://x:pw-dev-4@localhost:54321/db", PERSONA_PASSWORD: "unused-password-1" });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/APP_ENV=development/);
  });

  it("exits non-zero for a URL on another port with APP_ENV unset", () => {
    const r = run({ DATABASE_URL: "postgres://x:pw-prod-5@localhost:1/db", PERSONA_PASSWORD: "unused-password-1" });
    expect(r.status).not.toBe(0);
    expect(r.stderr + r.stdout).not.toContain("pw-prod-5");
  });

  it.each([
    ["?port=9", { DATABASE_URL: "postgres://x:pw-q-6@localhost:54321/db?port=9" }, /query/],
    ["?host=elsewhere.invalid", { DATABASE_URL: "postgres://x:pw-q-7@localhost:54321/db?host=elsewhere.invalid" }, /query/],
    ["PGPORT in the environment", { DATABASE_URL: "postgres://x:pw-q-8@localhost:54321/db", PGPORT: "9" }, /PGPORT/],
    ["PGHOST in the environment", { DATABASE_URL: "postgres://x:pw-q-9@localhost:54321/db", PGHOST: "elsewhere.invalid" }, /PGHOST/],
    ["PGSERVICE in the environment", { DATABASE_URL: "postgres://x:pw-q-10@localhost:54321/db", PGSERVICE: "prod" }, /PGSERVICE/],
  ])("exits non-zero before connecting with %s", (_, env, why) => {
    const r = run({ APP_ENV: "development", PERSONA_PASSWORD: "unused-password-1", ...env });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(why);
    expect(r.stderr + r.stdout).not.toMatch(/pw-q-\d+|Failed query|seeded development/);
  });

  it.each([
    ["APP_ENV=production", { APP_ENV: "production", DATABASE_URL: "postgres://x:pw-c-1@localhost:1/db" }, /APP_ENV=development/],
    ["APP_ENV=testing", { APP_ENV: "testing", DATABASE_URL: "postgres://x:pw-c-2@localhost:1/db" }, /APP_ENV=development/],
    ["AI_SETUP_PIPELINE=1 with APP_ENV=production", { AI_SETUP_PIPELINE: "1", APP_ENV: "production", DATABASE_URL: "postgres://x:pw-c-3@localhost:1/db" }, /APP_ENV=development/],
    ["?port=1", { APP_ENV: "development", DATABASE_URL: "postgres://x:pw-c-4@localhost:54321/db?port=1" }, /query/],
    ["PGPORT=1", { APP_ENV: "development", DATABASE_URL: "postgres://x:pw-c-5@localhost:54321/db", PGPORT: "1" }, /PGPORT/],
    ["a URL on another port", { APP_ENV: "development", DATABASE_URL: "postgres://x:pw-c-6@localhost:1/db" }, /port 1,/],
  ])("db:seed:customers exits 1 before connecting for %s", (_, env, why) => {
    const r = run({ PERSONA_PASSWORD: "unused-password-1", SMOKE_PASSWORD: "unused-smoke-1234", ...env }, ["--customers"]);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(why);
    expect(r.stderr + r.stdout).not.toMatch(/pw-c-\d|Failed query|seeded development|seed: \d+ created/);
  });

  it("exits non-zero for a :54322 URL", () => {
    const r = run({ APP_ENV: "development", DATABASE_URL: "postgres://x:pw-test-3@localhost:54322/db", PERSONA_PASSWORD: "unused-password-1" });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toMatch(/port 54322/);
  });
});
