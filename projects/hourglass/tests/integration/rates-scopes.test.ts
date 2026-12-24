// CLK-291: rates of a project and of a person. Who sees and changes them, and that a scope is always the session's own.
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/format/preferences";
import type { Context } from "@/server/context";
import type { RateScope } from "@/server/rates";

const url = inject("databaseUrl");
process.env.DATABASE_URL = url;

const { getBilling, readCurrency, removeRate, setRate } = await import("@/server/rates");
const { getDb } = await import("@/db/client");

const sql = postgres(url, { max: 4, onnotice: () => {} });
afterAll(() => sql.end());

/** `outsider` is never a member of the caller's workspace. */
const people = { owner: crypto.randomUUID(), admin: crypto.randomUUID(), admin2: crypto.randomUUID(), member: crypto.randomUUID(), outsider: crypto.randomUUID() };
type Person = keyof typeof people;

let workspaceId: string;
let projectId: string;
let secondProjectId: string;

const newWorkspace = async () => (await sql<{ id: string }[]>`insert into workspaces (name) values ('Scopes Co') returning id`)[0]!.id;
const newProject = async (workspace: string, name: string) =>
  (await sql<{ id: string }[]>`insert into projects (workspace_id, name, color) values (${workspace}, ${name}, '#0ea5e9') returning id`)[0]!.id;
const join = (workspace: string, who: Person, role: Context["role"] = "member") =>
  sql`insert into workspace_members (workspace_id, user_id, role) values (${workspace}, ${people[who]}, ${role})`;

function as(who: Person, role: Context["role"], workspace = workspaceId): Context {
  return {
    user: { id: people[who], name: who, email: `${who}@example.test`, timezone: "UTC", prefs: DEFAULT_PREFERENCES },
    workspace: { id: workspace, name: "Scopes Co" },
    role,
    sessionId: "s",
  };
}
const owner = () => as("owner", "owner");

beforeAll(async () => {
  for (const id of Object.values(people)) await sql`insert into "user" (id, name, email) values (${id}, 'Person', ${`${id}@example.test`})`;
});

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-24T12:00:00Z") });
  workspaceId = await newWorkspace();
  await join(workspaceId, "owner", "owner");
  await join(workspaceId, "admin", "admin");
  await join(workspaceId, "admin2", "admin");
  await join(workspaceId, "member");
  projectId = await newProject(workspaceId, "Site");
  secondProjectId = await newProject(workspaceId, "App");
});
afterAll(() => vi.useRealTimers());

const theProject = (): RateScope => ({ projectId });
const theMember = (): RateScope => ({ userId: people.member });

const add = (scope: RateScope, rate: string, from = "2026-01-01", ctx = owner()) =>
  setRate(ctx, scope, { workspaceId: ctx.workspace.id, rate, from, currency: "USD" });
const change = (scope: RateScope, rateId: number, rate: string, from = "2026-01-01", ctx = owner()) =>
  setRate(ctx, scope, { workspaceId: ctx.workspace.id, rateId, rate, from, currency: "USD" });

/** A scope's rates in force, oldest first: "minor units @ start". */
async function rates(scope: RateScope, ctx = owner()) {
  const billing = await getBilling(ctx, scope);
  return billing!.rates.map((r) => `${r.minor} @ ${r.from.toISOString().slice(0, 10)}`).reverse();
}
const idOf = async (scope: RateScope, minor: number, ctx = owner()) => (await getBilling(ctx, scope))!.rates.find((r) => r.minor === minor)!.id;
/** Every rate in this file's workspaces; other files write rates to the same database at the same time. */
const dump = () => sql`
  select * from billable_rates
  where workspace_id in (select workspace_id from workspace_members where user_id in ${sql(Object.values(people))})
  order by id`;

const ok = { ok: true };
const projectNotFound = { ok: false, code: "not_found", error: "Project not found.", field: undefined };
const memberNotFound = { ok: false, code: "not_found", error: "Member not found.", field: undefined };

/** Another workspace: the caller's owner owns it too, and it has its own project and a person the caller's doesn't. */
async function elsewhere() {
  const id = await newWorkspace();
  await join(id, "owner", "owner");
  await join(id, "outsider");
  await join(id, "member");
  return { id, projectId: await newProject(id, "Theirs"), owner: as("owner", "owner", id) };
}

describe("a scope has its own rates", () => {
  it("saves a project's rate on that project and leaves the workspace's rates alone", async () => {
    expect(await add(null, "50")).toEqual(ok);
    expect(await add(theProject(), "80")).toEqual(ok);
    expect(await rates(theProject())).toEqual(["8000 @ 2026-01-01"]);
    expect(await rates(null)).toEqual(["5000 @ 2026-01-01"]);
    expect(await rates({ projectId: secondProjectId })).toEqual([]);
    expect(await sql`select project_id, user_id from billable_rates where rate_minor = 8000 and workspace_id = ${workspaceId}`).toEqual([{ project_id: projectId, user_id: null }]);
  });

  it("saves a member's rate on that person and leaves the workspace's rates alone", async () => {
    expect(await add(null, "50")).toEqual(ok);
    expect(await add(theMember(), "95")).toEqual(ok);
    expect(await rates(theMember())).toEqual(["9500 @ 2026-01-01"]);
    expect(await rates(null)).toEqual(["5000 @ 2026-01-01"]);
    expect(await rates({ userId: people.admin })).toEqual([]);
    expect(await sql`select project_id, user_id from billable_rates where rate_minor = 9500 and workspace_id = ${workspaceId}`).toEqual([{ project_id: null, user_id: people.member }]);
  });

  it("correcting, moving and removing a project's rate changes no other scope", async () => {
    await add(null, "50");
    await add(theMember(), "60");
    await add({ projectId: secondProjectId }, "70");
    await add(theProject(), "80");
    await add(theProject(), "90", "2026-06-01");
    const others = () => sql`select * from billable_rates where workspace_id = ${workspaceId} and project_id is distinct from ${projectId} order by id`;
    const before = await others();

    expect(await add(theProject(), "85")).toEqual(ok);
    expect(await change(theProject(), await idOf(theProject(), 9000), "90", "2026-08-01")).toEqual(ok);
    expect(await rates(theProject())).toEqual(["8500 @ 2026-01-01", "9000 @ 2026-08-01"]);
    expect(await removeRate(owner(), theProject(), await idOf(theProject(), 9000))).toEqual(ok);
    expect(await rates(theProject())).toEqual(["8500 @ 2026-01-01"]);
    expect(await others()).toEqual(before);
  });

  it("lets a project, a member and the workspace each have a rate from the same start", async () => {
    for (const [scope, rate] of [[null, "50"], [theProject(), "80"], [theMember(), "95"]] as const) expect(await add(scope, rate)).toEqual(ok);
    expect(await rates(null)).toEqual(["5000 @ 2026-01-01"]);
    expect(await rates(theProject())).toEqual(["8000 @ 2026-01-01"]);
    expect(await rates(theMember())).toEqual(["9500 @ 2026-01-01"]);
  });

  it("getBilling returns only the asked scope's rates, and null for another workspace's project", async () => {
    await add(theProject(), "80");
    expect(await getBilling(owner())).toEqual({ currency: "USD", rates: [], hasRates: true, kept: [] });
    expect(await getBilling(owner(), theMember())).toEqual({ currency: "USD", rates: [], hasRates: true, kept: [] });
    expect((await getBilling(owner(), theProject()))!.rates.map((r) => r.minor)).toEqual([8000]);
    const other = await elsewhere();
    await add({ projectId: other.projectId }, "70", "2026-01-01", other.owner);
    expect(await getBilling(owner(), { projectId: other.projectId })).toBeNull();
  });
});

describe("a scope is checked against the session's workspace", () => {
  let other: Awaited<ReturnType<typeof elsewhere>>;
  beforeEach(async () => {
    other = await elsewhere();
  });

  // The database accepts such a row, so only the server's check stops it.
  it("refuses a project of another workspace and writes nothing", async () => {
    const before = await dump();
    const theirs = { projectId: other.projectId };
    expect(await add(theirs, "80")).toEqual(projectNotFound);
    expect(await removeRate(owner(), theirs, 1)).toEqual(projectNotFound);
    expect(await dump()).toEqual(before);
  });

  it("refuses a person who is not a member of the workspace and writes nothing", async () => {
    const before = await dump();
    const them = { userId: people.outsider };
    expect(await add(them, "80")).toEqual(memberNotFound);
    expect(await removeRate(owner(), them, 1)).toEqual(memberNotFound);
    expect(await getBilling(owner(), them)).toBeNull();
    expect(await dump()).toEqual(before);
  });

  it("gives the same answer for a foreign, a missing and a malformed id", async () => {
    const before = await dump();
    for (const id of [other.projectId, crypto.randomUUID(), "not-a-uuid", "a\u0000b"]) {
      const scope = { projectId: id };
      expect([await add(scope, "80"), await removeRate(owner(), scope, 1), await getBilling(owner(), scope)]).toEqual([projectNotFound, projectNotFound, null]);
    }
    for (const id of [people.outsider, crypto.randomUUID(), "", "a\u0000b", "x".repeat(101)]) {
      const scope = { userId: id };
      expect([await add(scope, "80"), await removeRate(owner(), scope, 1), await getBilling(owner(), scope)]).toEqual([memberNotFound, memberNotFound, null]);
    }
    expect(await dump()).toEqual(before);
  });

  it("refuses a scope that names both a project and a person", async () => {
    const before = await dump();
    const both = { projectId, userId: people.member } as unknown as RateScope;
    expect(await add(both, "80")).toEqual(projectNotFound);
    expect(await removeRate(owner(), both, 1)).toEqual(projectNotFound);
    expect(await getBilling(owner(), both)).toBeNull();
    expect(await dump()).toEqual(before);
  });

  it("refuses another workspace's rate id for a project and for a member", async () => {
    await add({ projectId: other.projectId }, "70", "2026-01-01", other.owner);
    await add(theMember(), "75", "2026-01-01", other.owner);
    const theirProjectRate = await idOf({ projectId: other.projectId }, 7000, other.owner);
    const theirMemberRate = await idOf(theMember(), 7500, other.owner);
    const before = await dump();
    for (const [scope, id] of [[theProject(), theirProjectRate], [theMember(), theirMemberRate]] as const) {
      expect(await change(scope, id, "1")).toMatchObject({ ok: false, code: "conflict" });
      expect(await removeRate(owner(), scope, id)).toMatchObject({ ok: false, code: "conflict" });
    }
    expect(await dump()).toEqual(before);
  });

  it("refuses a rate id that belongs to another scope", async () => {
    await add(null, "50");
    await add(theProject(), "80");
    const [workspaceRate, projectRate] = [await idOf(null, 5000), await idOf(theProject(), 8000)];
    const before = await dump();
    const wrong = [
      [theProject(), workspaceRate],
      [theMember(), workspaceRate],
      [null, projectRate],
      [{ projectId: secondProjectId }, projectRate],
      [theMember(), projectRate],
    ] as const;
    for (const [scope, id] of wrong) {
      expect(await change(scope, id, "1")).toMatchObject({ ok: false, code: "conflict" });
      expect(await removeRate(owner(), scope, id)).toMatchObject({ ok: false, code: "conflict" });
    }
    expect(await dump()).toEqual(before);
  });
});

describe("who can see and change a scope's rates", () => {
  it("gives a member nothing and refuses every project and member rate change, their own included", async () => {
    await add(theProject(), "80");
    await add(theMember(), "60");
    const [projectRate, ownRate] = [await idOf(theProject(), 8000), await idOf(theMember(), 6000)];
    const other = await elsewhere();
    const before = await dump();
    const me = as("member", "member");
    const scopes: [RateScope, number][] = [
      [theProject(), projectRate],
      [theMember(), ownRate],
      [{ userId: people.admin }, ownRate],
      [{ projectId: other.projectId }, projectRate],
    ];
    for (const [scope, id] of scopes) {
      expect(await getBilling(me, scope)).toBeNull();
      const answers = [await add(scope, "1", "2026-01-01", me), await change(scope, id, "1", "2026-01-01", me), await removeRate(me, scope, id)];
      for (const answer of answers) {
        expect(answer).toMatchObject({ ok: false, code: "forbidden" });
        expect(JSON.stringify(answer)).not.toMatch(/USD|80|60/);
      }
    }
    expect(await getBilling(me)).toBeNull();
    expect(await dump()).toEqual(before);
  });

  it("readCurrency is null for a member", async () => {
    expect(await readCurrency(getDb(), as("member", "member"))).toBeNull();
    expect(await readCurrency(getDb(), as("admin", "admin"))).toBe("USD");
  });

  it("lets an admin set the owner's, another admin's and their own rate", async () => {
    const admin = as("admin", "admin");
    for (const userId of [people.owner, people.admin2, people.admin]) {
      expect(await add({ userId }, "80", "2026-01-01", admin)).toEqual(ok);
      expect(await rates({ userId })).toEqual(["8000 @ 2026-01-01"]);
    }
    expect(await rates(null)).toEqual([]);
  });

  it("accepts a rate for an archived project", async () => {
    await sql`update projects set archived_at = now() where id = ${projectId}`;
    expect(await add(theProject(), "80")).toEqual(ok);
    expect(await rates(theProject())).toEqual(["8000 @ 2026-01-01"]);
    expect(await rates(null)).toEqual([]);
  });

  it("keeps the rates of a person who left, and refuses to change them", async () => {
    await add(theMember(), "80");
    const id = await idOf(theMember(), 8000);
    await sql`delete from workspace_members where workspace_id = ${workspaceId} and user_id = ${people.member}`;
    const before = await dump();
    expect(await add(theMember(), "90")).toEqual(memberNotFound);
    expect(await removeRate(owner(), theMember(), id)).toEqual(memberNotFound);
    expect(await getBilling(owner(), theMember())).toBeNull();
    expect(await dump()).toEqual(before);
    expect(before.filter((r) => r.user_id === people.member && r.workspace_id === workspaceId && r.replaced_at === null)).toHaveLength(1);
  });

  it("answers not found when the project is deleted while its rate is being saved", async () => {
    let saving: ReturnType<typeof add> | undefined;
    await sql.begin(async (deleting) => {
      await deleting`delete from projects where id = ${projectId}`;
      const [me] = await deleting<{ pid: number }[]>`select pg_backend_pid() as pid`;
      saving = add(theProject(), "80");
      saving.catch(() => {}); // asserted below
      const waiting = () => sql`select 1 from pg_stat_activity where ${me!.pid} = any(pg_blocking_pids(pid))`;
      await vi.waitFor(async () => expect(await waiting()).toHaveLength(1), { timeout: 10_000 });
    });
    expect(await saving).toEqual(projectNotFound);
  });
});
