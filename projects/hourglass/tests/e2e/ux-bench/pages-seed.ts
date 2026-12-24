// The data behind the Projects, Team and Reports captures: a second owner with three workspaces (main, large, empty) and
// a plain member who can sign in. The calendar's workspace (seed.ts) is not touched. Every id the captures expect to see
// is returned from here, so what a page should show never comes from what it drew.
import type { Browser, BrowserContext, BrowserContextOptions, Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import type postgres from "postgres";
import { addDays } from "../../../src/lib/time";
import { logIn, signUp } from "../helpers";

/** Fixed past dates, so a range in a URL shows the same data on every run. */
export const RANGES = {
  week: { from: "2026-11-23", to: "2026-11-29" },
  year: { from: "2025-12-01", to: "2026-11-29" },
  empty: { from: "2024-01-01", to: "2024-01-07" },
} as const;

const OWNER = "pages@ux.example.test";
const MEMBER = "lena@ux.example.test";

export type Item = { id: string; label: string };
export type StorageState = Exclude<BrowserContextOptions["storageState"], string | undefined>;

type Role = "owner" | "admin" | "member";
type Person = { id: string; name: string; email: string; role: Role };

const PEOPLE: [name: string, role: Role, email?: string][] = [
  ["Priya Admin", "admin"],
  ["Ada Admin", "admin"],
  ["Lena Fischer", "member"],
  ["Tomás Rivera", "member"],
  ["Sam Okafor", "member"],
  ["Noor Haddad", "member"],
  ["Jonas Weber", "member"],
  ["Alexandra Wilhelmina Konstantinopoulou-Fitzgerald of the Northern Office", "member", "alexandra.wilhelmina.konstantinopoulou-fitzgerald@an-unreasonably-long-company-domain.example.test"],
];

const CLIENTS = ["Acme Co", "Globex", "Initech", "Umbrella Labs", "Soylent Foods", "Stark Industries"];
const COLORS = ["#2563eb", "#db2777", "#16a34a", "#ea580c", "#9333ea", "#0891b2"];
export const LONG_PROJECT = "Customer onboarding redesign for the northern region, second phase with accessibility and docs review";

type ProjectSpec = [name: string, client: number | null, flags?: "archived" | "untimed"];
const PROJECTS: ProjectSpec[] = [
  ["Website redesign", 0],
  ["Brand guidelines", 0],
  ["Mobile app", 1],
  ["Quarterly report", 1],
  ["Data warehouse", 2],
  ["Support desk", 2],
  ["Lab portal", 3],
  ["Internal admin", null],
  [LONG_PROJECT, 4],
  ["Packaging study", 4],
  ["Arc reactor docs", 5, "untimed"],
  ["Trade show booth", 5, "untimed"],
  ["Legacy intranet", 0, "archived"],
  ["Holiday campaign", 1, "archived"],
];
const TAGS = ["meeting", "bugfix", "research", "design", "support"];

const WEEK_TASKS = [
  "Checkout review", "Invoice export", "Sprint planning", "Login bug", "Chart colors", "API pagination", "Client call", "Release notes", "Usability notes",
  "Empty states", "Search ranking", "Data cleanup", "Onboarding copy", "Icon set", "Load testing", "Standup", "Roadmap draft", "Payment retries",
];

const two = (n: number) => String(n).padStart(2, "0");

async function insertUser(db: postgres.Sql, name: string, email: string): Promise<string> {
  const id = randomUUID();
  await db`insert into "user" (id, name, email, email_verified, timezone) values (${id}, ${name}, ${email}, true, 'UTC')`;
  return id;
}

async function join(db: postgres.Sql, workspaceId: string, userId: string, role: Role, order: number) {
  // Fixed join dates keep the member list in one order, and make the main workspace the owner's oldest.
  const joined = new Date(Date.UTC(2025, 0, 1, 0, order));
  await db`insert into workspace_members (workspace_id, user_id, role, created_at) values (${workspaceId}, ${userId}, ${role}, ${joined})`;
}

async function workspace(db: postgres.Sql, name: string, ownerId: string, order: number): Promise<string> {
  const [ws] = await db<{ id: string }[]>`insert into workspaces (name) values (${name}) returning id`;
  await join(db, ws!.id, ownerId, "owner", order);
  return ws!.id;
}

async function insertClients(db: postgres.Sql, workspaceId: string): Promise<Item[]> {
  const out: Item[] = [];
  for (const name of CLIENTS) {
    const [row] = await db<{ id: string }[]>`insert into clients (workspace_id, name) values (${workspaceId}, ${name}) returning id`;
    out.push({ id: row!.id, label: name });
  }
  return out;
}

async function insertProject(db: postgres.Sql, workspaceId: string, name: string, clientId: string | null, color: string, archived: boolean): Promise<string> {
  const [row] = await db<{ id: string }[]>`
    insert into projects (workspace_id, client_id, name, color, archived_at)
    values (${workspaceId}, ${clientId}, ${name}, ${color}, ${archived ? new Date("2026-10-01T00:00:00Z") : null}) returning id`;
  return row!.id;
}

type EntryRow = { workspace_id: string; user_id: string; project_id: string | null; description: string; billable: boolean; started_at: Date; ended_at: Date; duration_seconds: number };

function entry(workspaceId: string, userId: string, projectId: string | null, description: string, billable: boolean, start: string, minutes: number): EntryRow {
  const started = new Date(start);
  return { workspace_id: workspaceId, user_id: userId, project_id: projectId, description, billable, started_at: started, ended_at: new Date(started.getTime() + minutes * 60_000), duration_seconds: minutes * 60 };
}

/** 36 entries Monday to Friday of the last week, seven or eight a day across six people, each with its own description. */
function busyWeek(workspaceId: string, people: Person[], projects: string[]): EntryRow[] {
  return Array.from({ length: 36 }, (_, i) => {
    const day = addDays(RANGES.week.from, i % 5);
    const slot = Math.floor(i / 5);
    const project = i % 9 === 4 ? null : projects[i % projects.length]!;
    const description = `${WEEK_TASKS[i % WEEK_TASKS.length]!} ${two(i + 1)}`;
    return entry(workspaceId, people[i % 6]!.id, project, description, project !== null && i % 3 !== 0, `${day}T${two(8 + slot)}:${two((i % 4) * 10)}:00Z`, 20 + ((i * 17) % 40));
  });
}

/** 224 entries spread over the 51 weeks before the last one, none on a weekend. */
function earlier(workspaceId: string, people: Person[], projects: string[]): EntryRow[] {
  const days = 357;
  return Array.from({ length: 224 }, (_, i) => {
    let offset = Math.floor((i * days) / 224);
    while (offset % 7 > 4) offset -= 1;
    const day = addDays(RANGES.year.from, offset);
    const project = i % 11 === 5 ? null : projects[(i * 5) % projects.length]!;
    return entry(workspaceId, people[i % 6]!.id, project, `${WEEK_TASKS[(i * 7) % WEEK_TASKS.length]!} follow-up`, project !== null && i % 4 !== 0, `${day}T${two(9 + (i % 7))}:00:00Z`, 30 + ((i * 29) % 150));
  });
}

async function mainWorkspace(db: postgres.Sql, owner: Person, memberId: string) {
  const id = await workspace(db, "Northwind Studio", owner.id, 0);
  const people = [owner];
  for (const [i, [name, role, email]] of PEOPLE.entries()) {
    const address = name === "Lena Fischer" ? MEMBER : (email ?? `${name.split(" ")[0]!.toLowerCase().normalize("NFD").replace(/\W/g, "")}@ux.example.test`);
    const userId = address === MEMBER ? memberId : await insertUser(db, name, address);
    await join(db, id, userId, role, i + 1);
    people.push({ id: userId, name, email: address, role });
  }
  const clients = await insertClients(db, id);
  const projects: (Item & { archived: boolean; untimed: boolean })[] = [];
  for (const [i, [name, client, flag]] of PROJECTS.entries()) {
    const projectId = await insertProject(db, id, name, client === null ? null : clients[client]!.id, COLORS[i % COLORS.length]!, flag === "archived");
    projects.push({ id: projectId, label: name, archived: flag === "archived", untimed: flag === "untimed" });
  }
  const timed = projects.filter((p) => !p.untimed);
  const open = timed.filter((p) => !p.archived).map((p) => p.id);
  const week = busyWeek(id, people, open);
  const rows = [...week, ...earlier(id, people, timed.map((p) => p.id))];
  const written = await db<{ id: string; description: string }[]>`insert into time_entries ${db(rows)} returning id, description`;
  const weekTexts = new Set(week.map((e) => e.description));
  for (const name of TAGS) await db`insert into tags (workspace_id, name) values (${id}, ${name})`;
  await db`
    insert into time_entry_tags (workspace_id, time_entry_id, tag_id)
    select e.workspace_id, e.id, t.id from (select id, workspace_id, row_number() over (order by started_at, id) as n from time_entries where workspace_id = ${id}) e
    join (select id, row_number() over (order by name) as n from tags where workspace_id = ${id}) t on t.n = 1 + e.n % 5
    where e.n % 2 = 0`;
  const invites: (Item & { role: Role })[] = [];
  for (const [i, [email, role, days]] of ([["new.admin@ux.example.test", "admin", 1], ["contractor@ux.example.test", "member", 3], ["intern@ux.example.test", "member", 6]] as const).entries()) {
    const expires = new Date(Date.now() + days * 86_400_000);
    const [row] = await db<{ id: string }[]>`
      insert into workspace_invites (workspace_id, email, role, token, invited_by, created_at, expires_at)
      values (${id}, ${email}, ${role}, ${`ux-bench-invite-${i}-${randomUUID()}`}, ${owner.id}, ${new Date(expires.getTime() - 7 * 86_400_000)}, ${expires}) returning id`;
    invites.push({ id: row!.id, label: email, role });
  }
  return {
    id,
    clients,
    projects,
    members: people.map((p) => ({ id: p.id, label: p.name, role: p.role })),
    invites,
    weekEntries: written.filter((e) => weekTexts.has(e.description)).map((e) => ({ id: e.id, label: e.description })),
    entryCount: written.length,
  };
}

async function largeWorkspace(db: postgres.Sql, ownerId: string, others: string[]) {
  const id = await workspace(db, "Large Agency", ownerId, 100);
  for (const [i, userId] of others.entries()) await join(db, id, userId, i < 2 ? "admin" : "member", 101 + i);
  const clients = await insertClients(db, id);
  const projects: Item[] = [];
  for (let i = 0; i < 45; i++) {
    const name = `${["Audit", "Build", "Campaign", "Discovery", "Editorial"][i % 5]!} stream ${two(i + 1)}`;
    projects.push({ id: await insertProject(db, id, name, i % 8 === 7 ? null : clients[i % clients.length]!.id, COLORS[i % COLORS.length]!, false), label: name });
  }
  const rows = Array.from({ length: 120 }, (_, i) =>
    entry(id, i % 3 ? others[i % others.length]! : ownerId, projects[i % 40]!.id, `Delivery work ${two(i + 1)}`, i % 4 !== 0, `${addDays(RANGES.week.from, -7 * (i % 20))}T${two(8 + (i % 9))}:00:00Z`, 30 + ((i * 23) % 200)),
  );
  await db`insert into time_entries ${db(rows)}`;
  return { id, projects };
}

/** Signs in through a fresh context and makes `workspaceId` the workspace that session acts in. */
async function session(browser: Browser, base: BrowserContextOptions, db: postgres.Sql, email: string, workspaceId: string, signIn: (page: Page) => Promise<unknown>): Promise<StorageState> {
  const context: BrowserContext = await browser.newContext(base);
  await signIn(await context.newPage());
  const { cookies } = await context.storageState();
  await context.close();
  const cookie = cookies.find((c) => c.name.includes("session_token"));
  if (!cookie) throw new Error(`no session cookie after signing ${email} in`);
  const token = decodeURIComponent(cookie.value).split(".")[0]!;
  const moved = await db`update session set active_workspace_id = ${workspaceId} where token = ${token}`;
  if (moved.count !== 1) throw new Error(`no session row for ${email}`);
  // Cookies only, so every context starts with no stored theme.
  return { cookies, origins: [] };
}

const logInAs = (email: string) => async (page: Page) => {
  await page.goto("/login");
  await logIn(page, email);
  await page.waitForURL(/\/tracker$/);
};

export type PagesSeed = Awaited<ReturnType<typeof seedPages>>;

export async function seedPages(browser: Browser, base: BrowserContextOptions, db: postgres.Sql) {
  // Both people who sign in sign up through the app, so their passwords are real; their own workspaces are dropped.
  const signUpAs = async (email: string, name: string) => {
    const context = await browser.newContext(base);
    await signUp(await context.newPage(), { name, email, workspace: `${name} signup` });
    const { cookies } = await context.storageState();
    await context.close();
    const [user] = await db<{ id: string }[]>`select id from "user" where email = ${email}`;
    await db`delete from workspaces where id in (select workspace_id from workspace_members where user_id = ${user!.id})`;
    await db`update "user" set timezone = 'UTC' where id = ${user!.id}`;
    return { id: user!.id, storageState: { cookies, origins: [] } satisfies StorageState };
  };
  const ownerUser = await signUpAs(OWNER, "Paula Owner");
  const memberUser = await signUpAs(MEMBER, "Lena Fischer");
  const owner: Person = { id: ownerUser.id, name: "Paula Owner", email: OWNER, role: "owner" };

  const main = await mainWorkspace(db, owner, memberUser.id);
  const others: string[] = [];
  for (let i = 1; i <= 13; i++) others.push(await insertUser(db, `Agency Person ${two(i)}`, `agency${two(i)}@ux.example.test`));
  const large = await largeWorkspace(db, owner.id, others);
  const emptyId = await workspace(db, "Blank Slate Co", owner.id, 200);

  const states = {
    owner: await session(browser, base, db, OWNER, main.id, logInAs(OWNER)),
    member: await session(browser, base, db, MEMBER, main.id, logInAs(MEMBER)),
    large: await session(browser, base, db, OWNER, large.id, logInAs(OWNER)),
    empty: await session(browser, base, db, OWNER, emptyId, logInAs(OWNER)),
  };
  return { main, large, empty: { id: emptyId, members: [{ id: owner.id, label: owner.name }] }, ownerId: owner.id, states };
}
