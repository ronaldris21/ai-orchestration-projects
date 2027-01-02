// CLK-447: deleting an account empties the person and leaves the team's hours. Every table is read whole before and
// after, so a row of anybody else that changes, or a trace of the person that stays, fails here. Races: the other file.
import { and, asc, eq, sql as dsql, sum } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import * as schema from "@/db/schema";
import type { ReportFilterState } from "@/lib/reports/filters";
import type { Context } from "@/server/context";
import { emailKeys, queueEmail } from "@/server/email";
import { createLoginGuard } from "@/server/rate-limit";
import { purgeOneWorkspace } from "@/server/workspace-purge";
import { type AccountDb, changes, contextOf, deleteAccount, type Device, holding, listedFor, openAccountDb, PASSWORD, type Person, secondsAgo, signIn, signUp, snapshot } from "./helpers/account-db";

const current = vi.hoisted(() => ({ ctx: null as Context | null }));
vi.mock("@/server/context", () => ({ getContext: async () => current.ctx }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => {}, delete: () => {} }) }));

const { planAccountDeletion } = await import("@/server/account-deletion");
const { createWorkspace, listMemberships } = await import("@/server/workspaces");
const { previewInvite } = await import("@/server/invites");
const { entryAmountMinor } = await import("@/server/entry-amounts");
const { getDetailedExport, getDetailedReport, getSummaryReport } = await import("@/server/reports");
const { getAuth } = await import("@/server/auth");

const { account, billableRates, billingCheckouts, billingEvents, billingOpenCheckouts, billingSubscriptions, clients, projects, session, tags, timeEntries, timeEntryTags, timeEntryTombstones, user, verification, workspaceCurrencyChanges, workspaceInvites, workspaceMembers, workspaces } = schema;

let own: AccountDb;
let sql: AccountDb["sql"];
let db: AccountDb["db"];
let logged: MockInstance<typeof process.stderr.write>;
beforeAll(async () => {
  own = await openAccountDb();
  ({ sql, db } = own);
});
afterAll(async () => {
  await own?.close();
});
beforeEach(async () => {
  await sql`truncate "user", workspaces, verification, login_attempts, email_outbox, billing_events cascade`;
  logged = vi.spyOn(process.stderr, "write").mockReturnValue(true);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const HOUR = 3600;
const START = new Date("2026-11-03T09:00:00Z");
const at = (hours: number) => new Date(START.getTime() + hours * HOUR * 1000);
const soon = () => new Date(Date.now() + HOUR * 1000);
const RANGE = { from: "2026-11-01", to: "2026-11-30" };
const member = (workspaceId: string, p: Person, role: "admin" | "member" = "member") => db.insert(workspaceMembers).values({ workspaceId, userId: p.id, role });
const entry = (workspaceId: string, p: Person, hours: number, more: Partial<typeof timeEntries.$inferInsert> = {}) => ({ workspaceId, userId: p.id, createdBy: p.id, startedAt: START, endedAt: at(hours), durationSeconds: hours * HOUR, billable: true, ...more });
async function invite(workspaceId: string, email: string, by: Person, more: Partial<typeof workspaceInvites.$inferInsert> = {}) {
  const [row] = await db.insert(workspaceInvites).values({ workspaceId, email, token: crypto.randomUUID(), invitedBy: by.id, expiresAt: soon(), ...more }).returning();
  return row!;
}

/** Columns that keep a deleted person's random id, so that a team's records still add up and tell two people apart. */
const KEEPS_THE_ID = [
  "billable_rates.created_by",
  "billable_rates.replaced_by",
  "billable_rates.user_id",
  "time_entries.created_by",
  "time_entries.user_id",
  "time_entry_tombstones.created_by",
  "time_entry_tombstones.deleted_by",
  "time_entry_tombstones.user_id",
  "workspace_currency_changes.changed_by",
  "workspace_invites.invited_by",
];

/** The app's own settings: nothing of a person. */
// `billing_fake_records` stands for what a payment provider keeps on its side: it is never used in production.
const NOT_FILLED = ["app_meta", "billing_fake_records"];

/** Zelda owns Solo alone and is an admin of Olga's Team, with something of hers in every table that can hold it. */
async function world() {
  const zelda = await signUp(own, "Zelda Quillfeather");
  const olga = await signUp(own, "Olga Owner");
  const solo = await createWorkspace(db, zelda.id, "Solo Co");
  const team = await createWorkspace(db, olga.id, "Team Co");
  await member(team, zelda, "admin");
  await db.update(user).set({ image: "https://img.example.test/quillfeather.png", emailVerified: true, mustConfirmEmail: true, timezone: "Pacific/Chatham", weekStart: "saturday", dateFormat: "YYYY-MM-DD", timeFormat: "24h", durationFormat: "decimal" }).where(eq(user.id, zelda.id));
  await db.insert(account).values({ id: crypto.randomUUID(), accountId: "google-zelda", providerId: "google", userId: zelda.id, idToken: `claims of ${zelda.email}` });
  await db.insert(verification).values([
    { id: crypto.randomUUID(), identifier: `reset-password:${crypto.randomUUID()}`, value: zelda.id, expiresAt: soon() },
    { id: crypto.randomUUID(), identifier: zelda.email, value: "a code", expiresAt: soon() },
    { id: crypto.randomUUID(), identifier: olga.email, value: olga.id, expiresAt: soon() },
  ]);

  await db.insert(clients).values({ workspaceId: team, name: "Acme" });
  const [project] = await db.insert(projects).values({ workspaceId: team, name: "Rocket", color: "#112233" }).returning();
  const [tag] = await db.insert(tags).values({ workspaceId: team, name: "Deep work" }).returning();
  const entries = await db
    .insert(timeEntries)
    .values([
      entry(team, zelda, 2, { projectId: project!.id, description: "Call with Quillfeather" }),
      entry(team, zelda, 3, { description: "hers" }),
      entry(team, olga, 5, { projectId: project!.id, createdBy: zelda.id, description: "Olga's, added by Zelda" }),
      entry(solo, zelda, 1, { description: "alone" }),
    ])
    .returning();
  await db.insert(timeEntryTags).values({ workspaceId: team, timeEntryId: entries[0]!.id, tagId: tag!.id });
  await db.insert(billableRates).values([
    { workspaceId: team, currency: "USD", rateMinor: 5000, effectiveFrom: new Date("2026-01-01"), createdBy: olga.id },
    { workspaceId: team, currency: "USD", rateMinor: 4000, effectiveFrom: new Date("2026-01-01"), createdBy: olga.id, replacedAt: START, replacedBy: zelda.id },
    { workspaceId: team, userId: zelda.id, currency: "USD", rateMinor: 9000, effectiveFrom: new Date("2026-01-01"), createdBy: zelda.id },
  ]);
  await db.insert(workspaceCurrencyChanges).values({ workspaceId: team, fromCurrency: "EUR", toCurrency: "USD", changedBy: zelda.id });
  await db.insert(timeEntryTombstones).values({ entryId: crypto.randomUUID(), workspaceId: team, userId: zelda.id, createdBy: zelda.id, deletedBy: zelda.id, description: "undo me", startedAt: START, endedAt: at(1), billable: false, createdAt: START, expiresAt: soon() });
  const message = { kind: "reset-password", to: zelda.email, content: { subject: "For Zelda Quillfeather", text: zelda.email, html: zelda.email }, expiresAt: soon() };
  const limits = { perRecipientHour: 5, perRecipientDay: 5, perKindHour: 5 };
  expect(await queueEmail(db, message, { keys: emailKeys("integration-test-secret-0123456789"), limits, on: true })).toMatchObject({ ok: true });
  const [checkout] = await db.insert(billingCheckouts).values({ workspaceId: solo, provider: "stripe", priceKey: "pro-month", seats: 1, trialDays: 14, expiresAt: soon() }).returning();
  await db.insert(billingOpenCheckouts).values({ workspaceId: solo, checkoutId: checkout!.id });
  await db.insert(billingSubscriptions).values({ provider: "stripe", externalId: "sub_solo", workspaceId: solo, customerId: "cus_solo", status: "active", seats: 1, syncedSeq: BigInt(1), syncedAt: START, createdAt: START });
  await db.insert(billingEvents).values({ provider: "stripe", eventId: "evt_solo", type: "subscription.updated", subscriptionId: "sub_solo", receivedAt: START, dueAt: START });
  return { zelda, olga, solo, team, project: project!, entries };
}

/** The hours and money of a workspace, as its owner's reports give them and as the amounts are worked out. */
async function totals(owner: Person, workspaceId: string) {
  current.ctx = contextOf(owner, workspaceId, "owner");
  const summary = async (group: "project" | "user") => {
    const r = await getSummaryReport({ ...RANGE, group, sub: null });
    if (!r.ok) throw new Error(r.error);
    return { total: r.value.totalSeconds, billable: r.value.billableSeconds, groups: r.value.groups.map((g) => `${g.key} ${g.seconds} ${g.billableSeconds}`).sort() };
  };
  const detailed = await getDetailedReport({ ...RANGE, page: 1 });
  if (!detailed.ok) throw new Error(detailed.error);
  const amounts = await db
    .select({ userId: timeEntries.userId, projectId: timeEntries.projectId, amount: sum(entryAmountMinor("USD")) })
    .from(timeEntries)
    .where(eq(timeEntries.workspaceId, workspaceId))
    .groupBy(timeEntries.userId, timeEntries.projectId)
    .orderBy(asc(timeEntries.userId), asc(timeEntries.projectId));
  return { project: await summary("project"), user: await summary("user"), detailed: [detailed.value.count, detailed.value.totalSeconds, detailed.value.billableSeconds], amounts };
}

const canSignIn = (email: string, password = PASSWORD) => getAuth().api.signInEmail({ body: { email, password } }).then(() => true, () => false);
const userRow = async (id: string) => (await db.select().from(user).where(eq(user.id, id)))[0]!;
const ids = (rows: Record<string, unknown>[]) => rows.map((r) => r.id).sort();

describe("the account and the person", () => {
  it("keeps an emptied row, deletes what opens the account, and touches nobody else's row", async () => {
    const w = await world();
    const { zelda, olga } = w;
    await signIn(zelda);
    const device = await signIn(zelda);
    await signIn(olga);
    const fresh = await userRow((await signUp(own, "Somebody New")).id);
    const filled = await userRow(zelda.id);
    const same = Object.entries(filled).filter(([column, value]) => JSON.stringify(value) === JSON.stringify(fresh[column as keyof typeof fresh]));
    expect(same.map(([column]) => column), "world() fills every column of `user`, so that one the deletion forgets shows").toEqual(["deletedAt"]);
    const before = await snapshot(sql);
    for (const text of ["Quillfeather", zelda.email]) expect(holding(before, text).length).toBeGreaterThan(1);

    expect(await deleteAccount(device)).toEqual({ ok: true });

    const after = await snapshot(sql);
    const diff = changes(before, after);
    expect(Object.keys(diff).sort()).toEqual(["account", "session", "user", "verification", "workspace_members", "workspaces"]);
    for (const table of ["account", "session"]) {
      expect(diff[table]).toMatchObject({ gone: [{ user_id: zelda.id }, { user_id: zelda.id }], came: [] });
      expect(holding({ [table]: after[table]! }, zelda.id)).toEqual([]);
    }
    expect(diff.verification!.came).toEqual([]);
    expect(diff.verification!.gone.map((v) => [v.identifier === zelda.email, v.value === zelda.id]).sort()).toEqual([[false, true], [true, false]]);
    expect(diff.workspace_members!.came).toEqual([]);
    expect(diff.workspace_members!.gone.map((m) => [m.user_id, m.workspace_id]).sort()).toEqual([[zelda.id, w.solo], [zelda.id, w.team]].sort());
    expect(diff.workspaces!.gone).toMatchObject([{ id: w.solo, purge_at: null }]);
    expect(diff.workspaces!.came).toEqual([{ ...diff.workspaces!.gone[0], purge_at: expect.any(String) as string }]);

    // Nobody can tell the row from a new account's, but for the name, the address and the dates.
    const row = await userRow(zelda.id);
    const { id, email, createdAt, updatedAt, deletedAt } = row;
    expect(row).toEqual({ ...fresh, id, email, createdAt, updatedAt, deletedAt, name: `Deleted person ${zelda.id.slice(0, 4)}` });
    expect(fresh.deletedAt).toBeNull();
    expect([id, createdAt]).toEqual([zelda.id, new Date(String(diff.user!.gone[0]!.created_at))]);
    expect(email).toMatch(/^deleted-[0-9a-f]{8}-[0-9a-f-]{27}@deleted\.invalid$/);
    expect(email).not.toContain(zelda.id);
    expect(Math.abs(Date.now() - deletedAt!.getTime())).toBeLessThan(60_000);
    expect(updatedAt.getTime()).toBeGreaterThanOrEqual(deletedAt!.getTime() - 1000);
  });

  it("leaves no name, address, picture or time zone in any column once the own workspace is purged", async () => {
    const { zelda, solo, team } = await world();
    await invite(team, zelda.email, zelda);
    await invite(team, "friend@example.test", zelda);
    const device = await signIn(zelda);
    expect(await deleteAccount(device, "not her password")).toEqual({ ok: false, code: "wrong-password" });
    const before = await snapshot(sql);
    expect(Object.keys(before).filter((table) => before[table]!.length === 0), "world() fills every table, or the search below says nothing about it").toEqual(NOT_FILLED);
    expect(await deleteAccount(device)).toEqual({ ok: true });
    await db.update(workspaces).set({ purgeAt: dsql`now()` }).where(eq(workspaces.id, solo));
    expect(await purgeOneWorkspace(db)).toMatchObject({ workspaceId: solo, done: true });

    const after = await snapshot(sql);
    // What somebody wrote in an entry stays: it is the team's record.
    expect(holding(after, "Quillfeather")).toEqual(["time_entries.description"]);
    for (const text of [zelda.email, zelda.email.split("@")[0]!, "google-zelda", "Pacific/Chatham"]) expect(holding(after, text), text).toEqual([]);
    expect(holding(after, solo)).toEqual([]);
    // The random id is all that says whose the hours are.
    expect(holding(after, zelda.id)).toEqual([...KEEPS_THE_ID, "user.id"].sort());
  });

  it("nobody can log in to it, by the old address or the new one, and no session works", async () => {
    const { zelda } = await world();
    const [other, device] = [await signIn(zelda), await signIn(zelda)];
    expect(await deleteAccount(device)).toEqual({ ok: true });
    expect(await canSignIn(zelda.email)).toBe(false);
    expect(await canSignIn((await userRow(zelda.id)).email)).toBe(false);
    for (const d of [other, device]) expect(await getAuth().api.getSession({ headers: d.headers })).toBeNull();
  });

  it("the address signs up again as somebody new, with nothing of the old account", async () => {
    const { zelda, team } = await world();
    const pending = await invite(team, zelda.email, zelda);
    expect(await deleteAccount(await signIn(zelda))).toEqual({ ok: true });
    const again = await signUp(own, "Zelda Again", zelda.email);
    expect(again.id).not.toBe(zelda.id);
    expect(await listMemberships(db, again.id)).toEqual([]);
    expect(await db.$count(timeEntries, eq(timeEntries.userId, again.id))).toBe(0);
    expect(await previewInvite(db, pending.token)).toBeNull();
    expect((await userRow(zelda.id)).name).toBe(`Deleted person ${zelda.id.slice(0, 4)}`);
  });

  it("writes one line, with the id and nothing that names the person", async () => {
    const { zelda } = await world();
    await deleteAccount(await signIn(zelda));
    const lines = logged.mock.calls.map(([line]) => String(line));
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({ level: "info", evt: "account_deleted", userId: zelda.id });
    expect(lines[0]).not.toMatch(/quillfeather|zelda|@/i);
  });
});

// What `world()` doesn't fill would go unnoticed above, so a new column that points to a person fails until it is decided.
it("every column that points to a person is known: deleted with the account, or kept with the bare id", async () => {
  const columns = await sql<{ name: string }[]>`
    select c.conrelid::regclass || '.' || a.attname as name from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = any(c.conkey)
    where c.contype = 'f' and c.confrelid = '"user"'::regclass`;
  const deleted = ["account.user_id", "session.user_id", "workspace_members.user_id"];
  expect(columns.map((c) => c.name).sort(), "decide what src/server/account-deletion.ts does with it").toEqual([...deleted, ...KEEPS_THE_ID].sort());
});

describe("the team's hours", () => {
  it("stay, with the same totals and amounts, under the emptied name", async () => {
    const { zelda, olga, team } = await world();
    const before = await totals(olga, team);
    expect(before.user.total).toBe(10 * HOUR);
    expect(before.amounts.map((a) => a.amount).sort()).toEqual(["18000", "25000", "27000"]);
    const rows = (await snapshot(sql)).time_entries;

    expect(await deleteAccount(await signIn(zelda))).toEqual({ ok: true });

    expect(await totals(olga, team)).toEqual(before);
    expect((await snapshot(sql)).time_entries).toEqual(rows);
    const detailed = await getDetailedReport({ ...RANGE, page: 1 });
    const names = detailed.ok ? detailed.value.entries.map((e) => e.userName) : [];
    expect([...new Set(names)].sort()).toEqual([`Deleted person ${zelda.id.slice(0, 4)}`, "Olga Owner"].sort());
  });

  it("two deleted people are two rows, and both can still be filtered", async () => {
    const { zelda, olga, team } = await world();
    const bob = await signUp(own, "Bob Gone");
    await member(team, bob);
    await db.insert(timeEntries).values(entry(team, bob, 4));
    for (const p of [zelda, bob]) expect(await deleteAccount(await signIn(p))).toEqual({ ok: true });
    current.ctx = contextOf(olga, team, "owner");
    const r = await getSummaryReport({ ...RANGE, group: "user", sub: null });
    const label = (p: Person) => `Deleted person ${p.id.slice(0, 4)}`;
    expect(r.ok && r.value.groups.map((g) => [g.key, g.label, g.seconds])).toEqual([
      ...[[zelda.id, label(zelda), 5 * HOUR], [olga.id, olga.name, 5 * HOUR]].sort((a, b) => String(a[1]).localeCompare(String(b[1]))),
      [bob.id, label(bob), 4 * HOUR],
    ]);
  });

  it("the export has no address for a deleted person, and still has the others'", async () => {
    const { zelda, olga, team } = await world();
    await deleteAccount(await signIn(zelda));
    current.ctx = contextOf(olga, team, "owner");
    const people = new Map<string, string | null>();
    await getDetailedExport({ ...RANGE, filters: undefined as ReportFilterState | undefined }, () => (rows) => rows.forEach((e) => void people.set(e.userName!, e.email)));
    expect(Object.fromEntries(people)).toEqual({ [`Deleted person ${zelda.id.slice(0, 4)}`]: null, [olga.name]: olga.email });
  });
});

describe("the workspaces", () => {
  it("one owned alone goes a minute later, with everything in it, and the one of somebody else stays", async () => {
    const { zelda, olga, solo, team } = await world();
    expect(await planAccountDeletion(db, zelda.id)).toEqual({ blocking: [], goes: [{ id: solo, name: "Solo Co", others: 0 }], stays: [{ id: team, name: "Team Co" }] });
    await deleteAccount(await signIn(zelda));
    const [{ wait }] = await sql<[{ wait: number }]>`select extract(epoch from purge_at - now())::float as wait from workspaces where id = ${solo}`;
    expect(wait).toBeGreaterThan(30);
    expect(wait).toBeLessThanOrEqual(60);
    expect(await purgeOneWorkspace(db)).toBeNull();
    await db.update(workspaces).set({ purgeAt: dsql`now()` }).where(eq(workspaces.id, solo));
    expect(await purgeOneWorkspace(db)).toMatchObject({ workspaceId: solo, done: true });
    expect(await db.$count(timeEntries, eq(timeEntries.workspaceId, solo))).toBe(0);
    expect((await listMemberships(db, olga.id)).map((m) => m.workspace.id)).toEqual([team]);
  });

  it("owning one with other people in it: nothing happens, and the answer names it", async () => {
    const { zelda, olga } = await world();
    const shared = await createWorkspace(db, zelda.id, "Shared Co");
    await member(shared, olga);
    await db.insert(timeEntries).values({ workspaceId: shared, userId: zelda.id, startedAt: START });
    const device = await signIn(zelda);
    const before = await snapshot(sql);
    expect(await deleteAccount(device)).toEqual({ ok: false, code: "owns-shared", workspaces: [{ id: shared, name: "Shared Co", others: 1 }] });
    expect(changes(before, await snapshot(sql))).toEqual({});
    expect(logged).not.toHaveBeenCalled();
  });

  it("one that is deleted already neither blocks nor is named, and keeps its own date", async () => {
    const { zelda, olga, solo } = await world();
    const hidden = await createWorkspace(db, zelda.id, "Hidden Co");
    await member(hidden, olga);
    const purgeAt = new Date(Date.now() + 14 * 24 * HOUR * 1000);
    await db.update(workspaces).set({ purgeAt }).where(eq(workspaces.id, hidden));
    const plan = await planAccountDeletion(db, zelda.id);
    expect([plan.blocking, plan.goes.map((w) => w.id)]).toEqual([[], [solo]]);
    expect(await deleteAccount(await signIn(zelda))).toEqual({ ok: true });
    expect((await db.select().from(workspaces).where(eq(workspaces.id, hidden)))[0]!.purgeAt).toEqual(purgeAt);
    expect(await db.$count(workspaceMembers, eq(workspaceMembers.userId, zelda.id))).toBe(0);
  });

  it("works for somebody in no workspace", async () => {
    const lone = await signUp(own, "Lone Person");
    expect(await deleteAccount(await signIn(lone))).toEqual({ ok: true });
    expect((await userRow(lone.id)).deletedAt).not.toBeNull();
  });
});

describe("a page that is out of date", () => {
  const OUTDATED = { ok: false, code: "page-outdated" };
  /** A guard that says whether the password was judged at all. */
  function watched() {
    const guard = createLoginGuard();
    return { guard, run: vi.spyOn(guard, "run") };
  }

  it("opened for another account with the same password deletes neither of the two", async () => {
    const { zelda } = await world();
    const page = await listedFor(await signIn(zelda));
    const second = await signUp(own, "Zelda Second");
    await createWorkspace(db, second.id, "Second Co");
    const device = await signIn(second);
    const before = await snapshot(sql);
    const { guard, run } = watched();
    expect(await deleteAccount(device, PASSWORD, { listed: page, guard })).toEqual(OUTDATED);
    // The account alone tells them apart when the page had no list.
    const empty = { account: zelda.id, goes: [] };
    await db.delete(workspaceMembers).where(eq(workspaceMembers.userId, second.id));
    expect(await deleteAccount(device, PASSWORD, { listed: empty, guard })).toEqual(OUTDATED);
    expect(run).not.toHaveBeenCalled();
    expect(Object.keys(changes(before, await snapshot(sql)))).toEqual(["workspace_members"]);
    expect(logged).not.toHaveBeenCalled();
  });

  it("does not delete a workspace it never listed, and says so before the password is judged", async () => {
    const { zelda, team, olga } = await world();
    const device = await signIn(zelda);
    const page = await listedFor(device);
    await createWorkspace(db, zelda.id, "Made Meanwhile");
    const before = await snapshot(sql);
    const { guard, run } = watched();
    for (const password of [PASSWORD, "not her password"]) expect(await deleteAccount(device, password, { listed: page, guard })).toEqual(OUTDATED);
    expect(run).not.toHaveBeenCalled();
    expect(changes(before, await snapshot(sql))).toEqual({});

    // One that was listed as staying and is now hers alone would go as well.
    const fresh = await listedFor(device);
    await db.delete(workspaceMembers).where(and(eq(workspaceMembers.workspaceId, team), eq(workspaceMembers.userId, olga.id)));
    await db.update(workspaceMembers).set({ role: "owner" }).where(and(eq(workspaceMembers.workspaceId, team), eq(workspaceMembers.userId, zelda.id)));
    expect(await deleteAccount(device, PASSWORD, { listed: fresh })).toEqual(OUTDATED);
  });

  it("still works when a workspace it listed is not theirs any more", async () => {
    const { zelda } = await world();
    const device = await signIn(zelda);
    const { account: me, goes } = await listedFor(device);
    expect(await deleteAccount(device, PASSWORD, { listed: { account: me, goes: [...goes, crypto.randomUUID()] } })).toEqual({ ok: true });
  });
});

describe("the timer and the invites", () => {
  it("a running timer is stopped now and kept", async () => {
    const { zelda, team } = await world();
    const [running] = await db.insert(timeEntries).values({ workspaceId: team, userId: zelda.id, description: "still going", startedAt: secondsAgo(90) }).returning();
    await deleteAccount(await signIn(zelda));
    const [kept] = await db.select().from(timeEntries).where(eq(timeEntries.id, running!.id));
    expect(kept).toEqual({ ...running, endedAt: expect.any(Date) as Date, durationSeconds: expect.any(Number) as number, updatedAt: kept!.updatedAt });
    expect(kept!.endedAt!.getTime() % 1000).toBe(0);
    expect(Math.abs(Date.now() - kept!.endedAt!.getTime())).toBeLessThan(60_000);
    expect(kept!.durationSeconds).toBeGreaterThanOrEqual(89);
  });

  it("one left running for months is kept with the most an entry may have", async () => {
    const { zelda, team } = await world();
    const [running] = await db.insert(timeEntries).values({ workspaceId: team, userId: zelda.id, startedAt: new Date("2026-01-05T09:00:00Z") }).returning();
    await deleteAccount(await signIn(zelda));
    expect((await db.select().from(timeEntries).where(eq(timeEntries.id, running!.id)))[0]).toMatchObject({ durationSeconds: 999 * HOUR });
  });

  it("invites to the address go, used ones too; the ones they sent stop working until somebody keeps them", async () => {
    const { zelda, olga, team } = await world();
    const elsewhere = await createWorkspace(db, olga.id, "Elsewhere Co");
    const to = [await invite(team, zelda.email, olga, { acceptedAt: new Date() }), await invite(elsewhere, zelda.email, olga), await invite(elsewhere, zelda.email, olga, { expiresAt: new Date(Date.now() - 1000) })];
    const sent = await invite(team, "friend@example.test", zelda);
    const others = await invite(team, "other@example.test", olga);
    expect(await previewInvite(db, sent.token)).not.toBeNull();
    const before = await snapshot(sql);

    await deleteAccount(await signIn(zelda));

    const { workspace_invites: diff } = changes(before, await snapshot(sql));
    expect(ids(diff!.gone)).toEqual(ids(to));
    expect(diff!.came).toEqual([]);
    expect(await previewInvite(db, sent.token)).toBeNull();
    expect(await previewInvite(db, others.token)).not.toBeNull();
    const { keepInvite } = await import("@/server/invites");
    expect((await keepInvite(db, contextOf(olga, team, "owner"), sent.id)).ok).toBe(true);
    expect(await previewInvite(db, sent.token)).not.toBeNull();
  });
});

describe("a refusal changes nothing", () => {
  const unchanged = async (device: Device, run: () => Promise<unknown>) => {
    const but = (snap: Record<string, string[]>) => ({ ...snap, login_attempts: [] });
    const before = but(await snapshot(sql));
    const answer = await run();
    expect(changes(before, but(await snapshot(sql)))).toEqual({});
    expect(await getAuth().api.getSession({ headers: device.headers })).not.toBeNull();
    return answer;
  };
  const failures = async () => (await db.select().from(schema.loginAttempts)).reduce((n, r) => n + r.attempts, 0);

  it("a wrong password, counted with the logins and delayed after the sixth", async () => {
    const { zelda } = await world();
    const device = await signIn(zelda);
    const guard = createLoginGuard();
    const now = Date.now();
    const counted = await failures();
    const answers: unknown[] = [];
    await unchanged(device, async () => {
      for (let i = 0; i < 10; i++) answers.push(await deleteAccount(device, "not the password", { guard, now }));
    });
    expect(answers.slice(0, 6)).toEqual(Array(6).fill({ ok: false, code: "wrong-password" }));
    expect(answers.slice(6)).toEqual(Array(4).fill({ ok: false, retryAfter: expect.any(Number) as number }));
    expect(await failures()).toBe(counted + 6);
    // The right password has to wait as well: it is one budget.
    expect(await unchanged(device, () => deleteAccount(device, PASSWORD, { guard, now }))).toEqual({ ok: false, retryAfter: expect.any(Number) as number });
  });

  it.each([
    ["no password", ""],
    ["one that is too long", "x".repeat(129)],
  ])("%s, not counted and never hashed", async (_, password) => {
    const { zelda } = await world();
    const device = await signIn(zelda);
    const verify = vi.spyOn((await getAuth().$context).password, "verify");
    const counted = await failures();
    expect(await unchanged(device, () => deleteAccount(device, password))).toEqual({ ok: false, code: "wrong-password" });
    expect(verify).not.toHaveBeenCalled();
    expect(await failures()).toBe(counted);
  });

  it("a session that has ended, not counted", async () => {
    const { zelda } = await world();
    const [ended, device] = [await signIn(zelda), await signIn(zelda)];
    await db.delete(session).where(eq(session.id, ended.session.sessionId));
    const counted = await failures();
    expect(await unchanged(device, () => deleteAccount(ended))).toEqual({ ok: false, code: "session-ended" });
    expect(await failures()).toBe(counted);
  });

  // The last statement fails, so everything before it has to come back.
  it("an error at the last step", async () => {
    const { zelda, team } = await world();
    await db.insert(timeEntries).values({ workspaceId: team, userId: zelda.id, startedAt: START });
    await invite(team, zelda.email, zelda);
    const device = await signIn(zelda);
    await sql.unsafe(`create function refuse_empty() returns trigger language plpgsql as $$ begin raise exception 'planted'; end $$;
      create trigger refuse_empty before update on "user" for each row when (new.deleted_at is not null) execute function refuse_empty()`);
    try {
      const error = await unchanged(device, () => deleteAccount(device).then(() => null, (e: unknown) => e));
      expect(error).toBeInstanceOf(Error);
    } finally {
      await sql.unsafe(`drop trigger refuse_empty on "user"; drop function refuse_empty()`);
    }
    expect(logged).not.toHaveBeenCalled();
    expect(await deleteAccount(device)).toEqual({ ok: true });
  });
});
