// CLK-389: the Projects, Clients, Tags, Members and Pending invites lists, one page of 50 at a time. Search, filters and
// sort run over every row, every order ends in a unique column, and every read stays in the session's workspace.
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { WorkspaceRole } from "@/db/schema";
import type { Page } from "@/server/paging";

const url = inject("databaseUrl");
process.env.DATABASE_URL = url;

// Imported after DATABASE_URL is set: the modules' pooled client reads it on first use.
const { getDb } = await import("@/db/client");
const { pageClients } = await import("@/server/clients");
const { pageTags } = await import("@/server/tags");
const { pageInvites } = await import("@/server/invites");
const { countTeam, pageMembers } = await import("@/server/members");
const { pageProjects } = await import("@/server/project-page");

const sql = postgres(url, { max: 2, onnotice: () => {} });
const db = getDb();
const RUN = `lp${Date.now().toString(36)}`;

let serial = 0;
const unique = () => `${RUN}-${String(serial++).padStart(5, "0")}`;

async function workspace(): Promise<string> {
  const [row] = await sql<{ id: string }[]>`insert into workspaces (name) values (${unique()}) returning id`;
  return row!.id;
}

async function person(name: string, email = `${unique()}@example.test`): Promise<string> {
  const id = unique();
  await sql`insert into "user" (id, name, email) values (${id}, ${name}, ${email})`;
  return id;
}

async function join(ws: string, userId: string, role: WorkspaceRole = "member", joined = "2026-01-01T00:00:00Z") {
  await sql`insert into workspace_members (workspace_id, user_id, role, created_at) values (${ws}, ${userId}, ${role}, ${joined})`;
  return userId;
}

async function client(ws: string, name: string, archived = false): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into clients (workspace_id, name, archived_at) values (${ws}, ${name}, ${archived ? new Date() : null}) returning id`;
  return row!.id;
}

async function project(ws: string, name: string, o: { client?: string; archived?: boolean } = {}): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into projects (workspace_id, client_id, name, color, archived_at)
    values (${ws}, ${o.client ?? null}, ${name}, '#2563eb', ${o.archived ? new Date() : null}) returning id`;
  return row!.id;
}

async function tag(ws: string, name: string, archived = false) {
  await sql`insert into tags (workspace_id, name, archived_at) values (${ws}, ${name}, ${archived ? new Date() : null})`;
}

type Invite = { by: string; role?: WorkspaceRole; created?: string; expired?: boolean; accepted?: boolean };

async function invite(ws: string, email: string, o: Invite): Promise<string> {
  const day = 24 * 60 * 60 * 1000;
  const [row] = await sql<{ id: string }[]>`
    insert into workspace_invites (workspace_id, email, role, token, invited_by, created_at, expires_at, accepted_at)
    values (${ws}, ${email}, ${o.role ?? "member"}, ${unique()}, ${o.by}, ${o.created ?? "2026-01-01T00:00:00Z"},
            ${new Date(Date.now() + (o.expired ? -day : day))}, ${o.accepted ? new Date() : null})
    returning id`;
  return row!.id;
}

/** One entry of `seconds`, or a running timer when null. */
async function entry(ws: string, userId: string, projectId: string, seconds: number | null, on: postgres.Sql | postgres.TransactionSql = sql) {
  const start = new Date("2026-03-01T00:00:00Z");
  await on`
    insert into time_entries (workspace_id, user_id, project_id, started_at, ended_at, duration_seconds)
    values (${ws}, ${userId}, ${projectId}, ${start}, ${seconds === null ? null : new Date(start.getTime() + seconds * 1000)}, ${seconds})`;
}

const as = (ws: string, userId: string, role: WorkspaceRole = "owner") => ({ workspace: { id: ws }, user: { id: userId }, role });

type Sort = "name" | "client" | "tracked";
const projectPage = (ctx: ReturnType<typeof as>, q: Partial<Parameters<typeof pageProjects>[1]> = {}) =>
  pageProjects(ctx, { page: 1, sort: "name", dir: "asc", ...q });

afterAll(async () => {
  await sql`delete from time_entries where user_id like ${`${RUN}-%`}`;
  await sql`delete from workspaces where name like ${`${RUN}-%`}`;
  await sql`delete from "user" where id like ${`${RUN}-%`}`;
  await sql.end();
});

const names = <T extends { name: string }>(page: Page<T>) => page.rows.map((r) => r.name);

describe("names with accents", () => {
  const scrambled = ["Zebra", "fox", "Éclair", "eagle", "Ángel"];
  const expected = ["Ángel", "eagle", "Éclair", "fox", "Zebra"];
  let ws: string;
  let me: string;

  beforeAll(async () => {
    ws = await workspace();
    me = await person("Owner");
    await join(ws, me, "owner");
    for (const name of scrambled) {
      const id = await client(ws, name);
      await tag(ws, name);
      await project(ws, name);
      await project(ws, `For ${name}`, { client: id });
    }
  });

  it("sort as people expect on Clients, Tags and Projects", async () => {
    expect(names(await pageClients(as(ws, me), { page: 1 }))).toEqual(expected);
    expect(names(await pageTags(as(ws, me), { page: 1 }))).toEqual(expected);
    const projects = names(await projectPage(as(ws, me))).filter((n) => !n.startsWith("For "));
    expect(projects).toEqual(expected);
  });

  it("sort as people expect when Projects are sorted by client or by tracked time", async () => {
    const byClient = await projectPage(as(ws, me), { sort: "client" });
    expect(byClient.rows.slice(0, 5).map((r) => r.clientName)).toEqual(expected);
    // No client comes last, and those are in name order among themselves.
    expect(names(byClient).slice(5)).toEqual(expected);
    const byTracked = names(await projectPage(as(ws, me), { sort: "tracked", dir: "desc" })).filter((n) => !n.startsWith("For "));
    expect(byTracked).toEqual(expected);
  });
});

describe("pages of 50 over 120 rows", () => {
  let ws: string;
  let owner: string;
  let clientIds: string[];
  let projectIds: string[];
  let userIds: string[];
  let inviteIds: string[];

  beforeAll(async () => {
    ws = await workspace();
    owner = await person("Owner");
    await join(ws, owner, "owner", "2025-01-01T00:00:00Z");
    clientIds = [];
    projectIds = [];
    for (let i = 0; i < 120; i++) {
      const n = String(i).padStart(3, "0");
      clientIds.push(await client(ws, `Client ${n}`));
      // The same name 120 times (one per client), so only the last column of each order can tell them apart.
      projectIds.push(await project(ws, "Same", { client: clientIds[i] }));
      await tag(ws, `Tag ${n}`);
    }
    // 119 people who joined at the same instant: only the user id orders them. Inserted backwards on purpose.
    userIds = [];
    for (let i = 118; i >= 0; i--) userIds.push(await join(ws, await person(`Person ${i}`)));
    inviteIds = [];
    for (let i = 0; i < 120; i++) inviteIds.push(await invite(ws, `invite${String(i).padStart(3, "0")}@example.test`, { by: owner }));
  });

  /** Reads the three pages and checks their sizes, their numbers and that no row repeats. Returns the ids in order. */
  async function walk<T>(read: (page: number) => Promise<Page<T>>, id: (row: T) => string): Promise<string[]> {
    const pages = [await read(1), await read(2), await read(3)];
    expect(pages.map((p) => [p.rows.length, p.count, p.page, p.pageCount, p.pageSize])).toEqual([
      [50, 120, 1, 3, 50],
      [50, 120, 2, 3, 50],
      [20, 120, 3, 3, 50],
    ]);
    const ids = pages.flatMap((p) => p.rows.map(id));
    expect(new Set(ids).size).toBe(120);
    return ids;
  }

  it.each([
    ["name", "asc"],
    ["name", "desc"],
    ["tracked", "asc"],
    ["tracked", "desc"],
  ] as [Sort, "asc" | "desc"][])("Projects by %s %s: equal rows go by id", async (sort, dir) => {
    const ids = await walk((page) => projectPage(as(ws, owner), { sort, dir, page }), (r) => r.id);
    expect(ids).toEqual([...projectIds].sort());
  });

  it.each(["asc", "desc"] as const)("Projects by client %s", async (dir) => {
    const ids = await walk((page) => projectPage(as(ws, owner), { sort: "client", dir, page }), (r) => r.id);
    expect(ids).toEqual(dir === "asc" ? projectIds : [...projectIds].reverse());
  });

  it("Clients and Tags, in name order", async () => {
    expect(await walk((page) => pageClients(as(ws, owner), { page }), (r) => r.id)).toEqual(clientIds);
    const tagNames = await walk((page) => pageTags(as(ws, owner), { page }), (r) => r.name);
    expect(tagNames).toEqual([...tagNames].sort());
  });

  it("Members: the owner, then the rest by join date and user id", async () => {
    const ids = await walk((page) => pageMembers(db, as(ws, owner), { page }), (r) => r.userId);
    expect(ids).toEqual([owner, ...[...userIds].sort()]);
  });

  it("Pending invites: by creation, then id", async () => {
    const ids = await walk((page) => pageInvites(db, as(ws, owner), { page }), (r) => r.id);
    expect(ids).toEqual([...inviteIds].sort());
  });

  it("a page past the end gives the last page, and a page before the start the first", async () => {
    const ctx = as(ws, owner);
    const reads = [
      (page: number) => projectPage(ctx, { page }),
      (page: number) => pageClients(ctx, { page }),
      (page: number) => pageTags(ctx, { page }),
      (page: number) => pageMembers(db, ctx, { page }),
      (page: number) => pageInvites(db, ctx, { page }),
    ];
    for (const read of reads) {
      for (const [asked, shown, rows] of [[99, 3, 20], [999_999, 3, 20], [1e9, 3, 20], [0, 1, 50], [-1, 1, 50], [NaN, 1, 50], [2.5, 2, 50]]) {
        const got = await read(asked!);
        expect([asked, got.page, got.rows.length]).toEqual([asked, shown, rows]);
      }
    }
  });

  it("search finds a row that is on page 3", async () => {
    const ctx = as(ws, owner);
    expect(names(await pageClients(ctx, { page: 3, search: " client 119 " }))).toEqual(["Client 119"]);
    expect(names(await pageTags(ctx, { page: 1, search: "TAG 119" }))).toEqual(["Tag 119"]);
    expect((await pageInvites(db, ctx, { page: 3, search: "invite119@" })).count).toBe(1);
    expect(names(await pageMembers(db, ctx, { page: 3, search: "person 118" }))).toEqual(["Person 118"]);
    expect(await projectPage(ctx, { page: 3, search: "sam" })).toMatchObject({ count: 120, page: 3 });
    expect(await projectPage(ctx, { page: 3, search: "nothing like it" })).toMatchObject({ rows: [], count: 0, page: 1, pageCount: 1 });
  });
});

describe("filters and order", () => {
  let ws: string;
  let me: string;
  let acme: string;
  let beta: string;

  beforeAll(async () => {
    ws = await workspace();
    me = await person("Owner");
    await join(ws, me, "owner");
    acme = await client(ws, "Acme");
    beta = await client(ws, "Beta");
    await client(ws, "Gone", true);
    const a2 = await project(ws, "A two", { client: acme });
    const a1 = await project(ws, "A one", { client: acme });
    await project(ws, "B one", { client: beta });
    const loose = await project(ws, "Loose 100%");
    await project(ws, "Old", { client: acme, archived: true });
    await entry(ws, me, a1, 100);
    await entry(ws, me, a2, 300);
    await entry(ws, me, loose, 100);
    // A running timer has no duration yet, so it adds nothing.
    await entry(ws, me, a1, null);
    await tag(ws, "Live");
    await tag(ws, "Old", true);
  });

  it("status filters every list that has one", async () => {
    const ctx = as(ws, me);
    expect(names(await projectPage(ctx, { status: "archived" }))).toEqual(["Old"]);
    expect((await projectPage(ctx, { status: "all" })).count).toBe(5);
    expect((await projectPage(ctx)).count).toBe(4);
    expect(names(await pageClients(ctx, { page: 1, status: "archived" }))).toEqual(["Gone"]);
    expect((await pageClients(ctx, { page: 1, status: "all" })).count).toBe(3);
    expect(names(await pageTags(ctx, { page: 1 }))).toEqual(["Live"]);
    expect(names(await pageTags(ctx, { page: 1, status: "archived" }))).toEqual(["Old"]);
  });

  it("the client filter keeps one client's projects, or the ones with none", async () => {
    const ctx = as(ws, me);
    expect(names(await projectPage(ctx, { clientId: acme }))).toEqual(["A one", "A two"]);
    expect(names(await projectPage(ctx, { clientId: null }))).toEqual(["Loose 100%"]);
    expect(await projectPage(ctx, { clientId: "not-an-id" })).toMatchObject({ rows: [], count: 0 });
  });

  it("search takes its text literally, and text no name can hold matches nothing", async () => {
    const ctx = as(ws, me);
    expect(names(await projectPage(ctx, { search: "%" }))).toEqual(["Loose 100%"]);
    expect((await projectPage(ctx, { search: "_" })).count).toBe(0);
    expect((await projectPage(ctx, { search: "a".repeat(101) })).count).toBe(0);
    expect((await pageTags(ctx, { page: 1, search: "Li\u0000ve" })).count).toBe(0);
  });

  it("direction turns only the sorted column; ties stay in name order and no client stays last", async () => {
    const ctx = as(ws, me);
    expect(names(await projectPage(ctx, { dir: "desc" }))).toEqual(["Loose 100%", "B one", "A two", "A one"]);
    expect(names(await projectPage(ctx, { sort: "client" }))).toEqual(["A one", "A two", "B one", "Loose 100%"]);
    expect(names(await projectPage(ctx, { sort: "client", dir: "desc" }))).toEqual(["B one", "A one", "A two", "Loose 100%"]);
    expect(names(await projectPage(ctx, { sort: "tracked", dir: "desc" }))).toEqual(["A two", "A one", "Loose 100%", "B one"]);
    expect(names(await projectPage(ctx, { sort: "tracked" }))).toEqual(["B one", "A one", "Loose 100%", "A two"]);
  });

  it("a row carries its client's name and its tracked seconds", async () => {
    const page = await projectPage(as(ws, me), { sort: "client" });
    expect(page.rows.map((r) => [r.name, r.clientName, r.trackedSeconds])).toEqual([
      ["A one", "Acme", 100],
      ["A two", "Acme", 300],
      ["B one", "Beta", 0],
      ["Loose 100%", null, 100],
    ]);
  });

  it("a client carries its count of active projects", async () => {
    const page = await pageClients(as(ws, me), { page: 1, status: "all" });
    expect(page.rows.map((c) => [c.name, c.activeProjects])).toEqual([
      ["Acme", 2],
      ["Beta", 1],
      ["Gone", 0],
    ]);
  });
});

describe("nothingYet", () => {
  it("is true only for an unfiltered list in a workspace with no project at all", async () => {
    const [empty, archivedOnly, other] = [await workspace(), await workspace(), await workspace()];
    const me = await person("Owner");
    await project(archivedOnly, "Old", { archived: true });
    await project(other, "Theirs");
    expect((await projectPage(as(empty, me))).nothingYet).toBe(true);
    expect((await projectPage(as(empty, me), { search: "x" })).nothingYet).toBe(false);
    expect((await projectPage(as(empty, me), { status: "archived" })).nothingYet).toBe(false);
    expect((await projectPage(as(empty, me), { clientId: null })).nothingYet).toBe(false);
    expect((await projectPage(as(archivedOnly, me))).nothingYet).toBe(false);
    expect((await projectPage(as(other, me))).nothingYet).toBe(false);
  });
});

describe("workspace isolation", () => {
  let mine: string;
  let me: string;
  let acme: string;
  let alpha: string;
  let beta: string;
  let sam: string;

  beforeAll(async () => {
    mine = await workspace();
    const theirs = await workspace();
    me = await person("Owner");
    sam = await person("Sam", `${RUN}-sam@example.test`);
    const stranger = await person("Sam", `${RUN}-sam-too@example.test`);
    await join(mine, me, "owner");
    await join(mine, sam, "admin");
    await join(theirs, me, "owner");
    await join(theirs, sam, "admin");
    await join(theirs, stranger);
    // The same names on both sides.
    acme = await client(mine, "Acme");
    const theirAcme = await client(theirs, "Acme");
    alpha = await project(mine, "Alpha", { client: acme });
    beta = await project(mine, "Beta");
    const theirAlpha = await project(theirs, "Alpha", { client: theirAcme });
    await tag(mine, "Billing");
    await tag(theirs, "Billing");
    await invite(mine, "new@example.test", { by: sam });
    await invite(theirs, "new@example.test", { by: sam });
    await invite(theirs, "other@example.test", { by: sam });
    await entry(mine, sam, alpha, 100);
    await entry(mine, sam, beta, 50);
    await entry(theirs, stranger, theirAlpha, 999);
    // Rows the database refuses, written with the foreign keys off, to prove that each query checks the workspace itself:
    // their time on my project, and projects that point at the other side's client.
    await sql.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await entry(theirs, stranger, beta, 7_000, tx);
      await tx`insert into projects (workspace_id, client_id, name, color) values (${theirs}, ${acme}, 'Their stray', '#2563eb')`;
      await tx`insert into projects (workspace_id, client_id, name, color) values (${mine}, ${theirAcme}, 'My stray', '#2563eb')`;
    });
  });

  it("Projects: rows, count, tracked seconds and their order are this workspace's", async () => {
    const page = await projectPage(as(mine, me), { sort: "tracked", dir: "desc" });
    expect(page.rows.map((r) => [r.name, r.clientName, r.trackedSeconds])).toEqual([
      ["Alpha", "Acme", 100],
      ["Beta", null, 50],
      ["My stray", null, 0],
    ]);
    expect(page.count).toBe(3);
  });

  it("Clients and Tags: rows, count and active projects", async () => {
    const clients = await pageClients(as(mine, me), { page: 1 });
    expect(clients.rows.map((c) => [c.id, c.activeProjects])).toEqual([[acme, 1]]);
    expect(clients.count).toBe(1);
    const tags = await pageTags(as(mine, me), { page: 1 });
    expect([names(tags), tags.count]).toEqual([["Billing"], 1]);
  });

  it("Members and Pending invites: rows, counts, sent invites and the tab counts", async () => {
    const members = await pageMembers(db, as(mine, me), { page: 1 });
    expect(members.rows.map((m) => [m.userId, m.sentInvites])).toEqual([
      [me, 0],
      [sam, 1],
    ]);
    expect(members.count).toBe(2);
    expect((await pageMembers(db, as(mine, me), { page: 1, search: "sam" })).count).toBe(1);
    const invites = await pageInvites(db, as(mine, me), { page: 1 });
    expect([invites.rows.map((i) => i.email), invites.count]).toEqual([["new@example.test"], 1]);
    expect(await countTeam(db, as(mine, me))).toEqual({ members: 2, invites: 1 });
  });
});

describe("what a member may see", () => {
  let ws: string;
  let owner: string;
  let admin: string;
  let member: string;

  beforeAll(async () => {
    ws = await workspace();
    owner = await person("Olga");
    admin = await person("Adam");
    member = await person("Mina", `${RUN}-mina@example.test`);
    await join(ws, owner, "owner", "2026-01-01T00:00:00Z");
    await join(ws, admin, "admin", "2026-01-02T00:00:00Z");
    await join(ws, member, "member", "2026-01-03T00:00:00Z");
    const alpha = await project(ws, "Alpha");
    const beta = await project(ws, "Beta");
    await entry(ws, member, alpha, 10);
    await entry(ws, member, beta, 20);
    await entry(ws, admin, alpha, 1_000);
    await invite(ws, "a@example.test", { by: admin, role: "member" });
    await invite(ws, "b@example.test", { by: admin, role: "admin" });
    await invite(ws, "c@example.test", { by: owner });
    await invite(ws, "expired@example.test", { by: admin, expired: true });
    await invite(ws, "accepted@example.test", { by: admin, accepted: true });
  });

  const sums = async (role: WorkspaceRole, userId: string, sort: Sort) =>
    (await projectPage(as(ws, userId, role), { sort, dir: "desc" })).rows.map((r) => [r.name, r.trackedSeconds]);

  it("Projects: only their own time, in the column and in the sort", async () => {
    expect(await sums("owner", owner, "tracked")).toEqual([["Alpha", 1_010], ["Beta", 20]]);
    expect(await sums("admin", admin, "tracked")).toEqual([["Alpha", 1_010], ["Beta", 20]]);
    expect(await sums("member", member, "tracked")).toEqual([["Beta", 20], ["Alpha", 10]]);
    expect(await sums("member", member, "name")).toEqual([["Beta", 20], ["Alpha", 10]]);
  });

  it("Pending invites: no row, count or token", async () => {
    const page = await pageInvites(db, as(ws, member, "member"), { page: 1 });
    expect(page).toEqual({ rows: [], count: 0, page: 1, pageCount: 1, pageSize: 50 });
    expect(await countTeam(db, as(ws, member, "member"))).toEqual({ members: 3, invites: 0 });
  });

  it("Members: everyone, their own row first, and no one's invites", async () => {
    const page = await pageMembers(db, as(ws, member, "member"), { page: 1 });
    expect(page.rows.map((m) => [m.name, m.sentInvites])).toEqual([["Mina", 0], ["Olga", 0], ["Adam", 0]]);
  });

  it("an admin's own row comes first, then owner, admin and member", async () => {
    const page = await pageMembers(db, as(ws, admin, "admin"), { page: 1 });
    expect(page.rows.map((m) => [m.name, m.sentInvites])).toEqual([["Adam", 2], ["Olga", 1], ["Mina", 0]]);
    expect(await countTeam(db, as(ws, admin, "admin"))).toEqual({ members: 3, invites: 3 });
  });

  it("an invite whose sender was demoted is listed as not valid and not counted as sent", async () => {
    await sql`update workspace_members set role = 'member' where workspace_id = ${ws} and user_id = ${admin}`;
    try {
      const members = await pageMembers(db, as(ws, owner), { page: 1 });
      expect(members.rows.map((m) => [m.name, m.sentInvites])).toEqual([["Olga", 1], ["Adam", 0], ["Mina", 0]]);
      const invites = await pageInvites(db, as(ws, owner), { page: 1 });
      expect(invites.rows.map((i) => [i.email, i.valid, i.senderName]).sort()).toEqual([
        ["a@example.test", false, "Adam"],
        ["b@example.test", false, "Adam"],
        ["c@example.test", true, "Olga"],
      ]);
      expect(invites.rows.every((i) => i.token.startsWith(RUN))).toBe(true);
    } finally {
      await sql`update workspace_members set role = 'admin' where workspace_id = ${ws} and user_id = ${admin}`;
    }
  });

  it("Team search takes a name or an email, up to the longest address we accept", async () => {
    const long = `${"x".repeat(64)}@${"y".repeat(60)}.${"z".repeat(60)}.example.test`;
    await join(ws, await person("Lee", long), "member", "2026-01-04T00:00:00Z");
    await invite(ws, `inv-${long}`, { by: owner });
    const ctx = as(ws, owner);
    expect(long.length).toBeGreaterThan(100);
    expect(names(await pageMembers(db, ctx, { page: 1, search: long }))).toEqual(["Lee"]);
    expect((await pageInvites(db, ctx, { page: 1, search: `INV-${long}` })).count).toBe(1);
    expect(names(await pageMembers(db, ctx, { page: 1, search: "-MINA@" }))).toEqual(["Mina"]);
    expect(names(await pageMembers(db, ctx, { page: 1, search: "ada" }))).toEqual(["Adam"]);
    expect((await pageMembers(db, ctx, { page: 1, search: "a".repeat(255) })).count).toBe(0);
    // The tab counts ignore any search: they take none.
    expect(await countTeam(db, ctx)).toEqual({ members: 4, invites: 4 });
  });
});
