// CLK-446: the owner takes a deleted workspace back before its date. On its own migrated database, because the purge
// takes any workspace that is due and because a refusal is checked against every table whole.
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { type AccountDb, changes, contextOf, deleteAccount, type Device, openAccountDb, type Person, secondsAgo, signIn, signUp, snapshot } from "./helpers/account-db";
import { holdRow, untilBlockedBy, whileHeld } from "./helpers/barrier";

const signedIn = vi.hoisted(() => ({ session: null as unknown }));
vi.mock("@/server/context", () => ({ getSession: async () => signedIn.session }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => {}, delete: () => {} }) }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
}));

const { restoreWorkspaceAction } = await import("@/app/(app)/actions");
const { acceptInvite, previewInvite } = await import("@/server/invites");
const { deleteWorkspace, listDeletedWorkspaces, restoreWorkspace } = await import("@/server/workspace-deletion");
const { purgeOneWorkspace } = await import("@/server/workspace-purge");
const { createWorkspace, listMemberships } = await import("@/server/workspaces");

const { billableRates, billingCheckouts, billingOpenCheckouts, billingSubscriptions, clients, projects, session, tags, timeEntries, timeEntryTags, workspaceInvites, workspaceMembers, workspaces } = schema;
const NAME = "Doomed Co";
const REFUSED = { ok: false, error: "This workspace can't be restored anymore." };
const DAY = 24 * 60 * 60 * 1000;

let own: AccountDb;
let sql: AccountDb["sql"];
let db: AccountDb["db"];
let people: { owner: Person; admin: Person; member: Person; guest: Person };
let owner: Device;
let doomed: string;
const lines: string[] = [];

beforeAll(async () => {
  own = await openAccountDb();
  ({ sql, db } = own);
});
afterAll(async () => {
  await own?.close();
});
beforeEach(async () => {
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
  lines.splice(0);
  await sql`truncate "user", workspaces, verification, login_attempts cascade`;
  people = { owner: await signUp(own, "Olga Owner"), admin: await signUp(own, "Adam Admin"), member: await signUp(own, "Mia Member"), guest: await signUp(own, "Gus Guest") };
  doomed = await createWorkspace(db, people.owner.id, NAME);
  await db.insert(workspaceMembers).values([
    { workspaceId: doomed, userId: people.admin.id, role: "admin" },
    { workspaceId: doomed, userId: people.member.id, role: "member" },
  ]);
  owner = await signIn(people.owner);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const remove = async () => expect(await deleteWorkspace(db, contextOf(people.owner, doomed, "owner"), { workspaceId: doomed, name: NAME }, () => {})).toEqual({ ok: true });
const restore = (d: Device = owner, id = doomed) => restoreWorkspace(d.session, id, (line) => void lines.push(line));
const setDate = (interval: string, id = doomed) => sql`update workspaces set purge_at = now() + ${interval}::interval where id = ${id}`;
const dateOf = async (id = doomed) => (await db.select().from(workspaces).where(eq(workspaces.id, id)))[0]!.purgeAt;
const activeOf = async (d: Device) => (await db.select().from(session).where(eq(session.id, d.session.sessionId)))[0]!.activeWorkspaceId;
const listed = async (d: Device) => (await listDeletedWorkspaces(d.session)).map((w) => w.name);
const seen = async (p: Person) => (await listMemberships(db, p.id)).map((m) => m.workspace.id);
const setRole = (p: Person, role: string) => sql`update workspace_members set role = ${role} where workspace_id = ${doomed} and user_id = ${p.id}`;

/** A refusal answers the same sentence, writes nothing anywhere and logs nothing. */
async function refused(d: Device, id = doomed) {
  const before = await snapshot(sql);
  expect(await restore(d, id)).toEqual(REFUSED);
  expect(changes(before, await snapshot(sql))).toEqual({});
  expect(lines).toEqual([]);
}

describe("the list", () => {
  it("gives the owner the name and the date of what they deleted, the last one first", async () => {
    const older = await createWorkspace(db, people.owner.id, "Older Co");
    await createWorkspace(db, people.owner.id, "Live Co");
    await remove();
    await setDate("3 days", older);
    expect(await listDeletedWorkspaces(owner.session)).toEqual([
      { id: doomed, name: NAME, purgeAt: await dateOf() },
      { id: older, name: "Older Co", purgeAt: await dateOf(older) },
    ]);
  });

  it("is empty for an admin, a member, a stranger and a former owner", async () => {
    await remove();
    for (const p of [people.admin, people.member, people.guest]) expect(await listed(await signIn(p))).toEqual([]);
    await setRole(people.owner, "admin");
    expect(await listed(owner)).toEqual([]);
  });

  it("drops a workspace once its date has passed", async () => {
    await setDate("1 minute");
    expect(await listed(owner)).toEqual([NAME]);
    await setDate("-1 second");
    expect(await listed(owner)).toEqual([]);
  });
});

describe("restoring", () => {
  /** Something in every table a person fills. */
  async function fill() {
    const [client] = await db.insert(clients).values({ workspaceId: doomed, name: "Acme" }).returning();
    const [project] = await db.insert(projects).values({ workspaceId: doomed, name: "Site", color: "#112233", clientId: client!.id }).returning();
    const [tag] = await db.insert(tags).values({ workspaceId: doomed, name: "Call" }).returning();
    await db.insert(billableRates).values({ workspaceId: doomed, currency: "USD", rateMinor: 5000, effectiveFrom: secondsAgo(9000) });
    const entry = { workspaceId: doomed, projectId: project!.id, startedAt: secondsAgo(7200) };
    const [done] = await db.insert(timeEntries).values({ ...entry, userId: people.member.id, description: "done", endedAt: secondsAgo(3600), durationSeconds: 3600 }).returning();
    await db.insert(timeEntryTags).values({ workspaceId: doomed, timeEntryId: done!.id, tagId: tag!.id });
    const [running] = await db.insert(timeEntries).values({ ...entry, userId: people.admin.id, description: "running" }).returning();
    const token = crypto.randomUUID();
    await db.insert(workspaceInvites).values({ workspaceId: doomed, email: people.guest.email, token, invitedBy: people.owner.id, expiresAt: new Date(Date.now() + DAY) });
    const [checkout] = await db.insert(billingCheckouts).values({ workspaceId: doomed, provider: "test", priceKey: "team_monthly", seats: 3, trialDays: 0, expiresAt: new Date(Date.now() + DAY) }).returning();
    await db.insert(billingOpenCheckouts).values({ workspaceId: doomed, checkoutId: checkout!.id });
    await db.insert(billingSubscriptions).values({ provider: "test", externalId: "sub_doomed", workspaceId: doomed, customerId: "cus_1", status: "active", seats: 3, syncedSeq: 1n, syncedAt: secondsAgo(60), createdAt: secondsAgo(60) });
    return { running: running!.id, token };
  }

  it("brings everything back as it was, but for the timers that were stopped, and opens the workspace", async () => {
    const { running } = await fill();
    const before = await snapshot(sql);
    await remove();
    expect(await seen(people.admin)).toEqual([]);

    expect(await restore()).toEqual({ ok: true });
    const changed = changes(before, await snapshot(sql));
    expect(Object.keys(changed).sort()).toEqual(["session", "time_entries"]);
    expect(changed.time_entries!.came).toEqual([expect.objectContaining({ id: running, ended_at: expect.any(String) as string })]);
    expect(changed.session!.came).toEqual([expect.objectContaining({ id: owner.session.sessionId, active_workspace_id: doomed })]);

    for (const p of [people.owner, people.admin, people.member]) expect(await seen(p)).toEqual([doomed]);
    expect(await listed(owner)).toEqual([]);
  });

  it("makes a pending invite work again, and not one that has run out meanwhile", async () => {
    const { token } = await fill();
    await remove();
    expect(await previewInvite(db, token)).toBeNull();
    await restore();
    expect(await previewInvite(db, token)).toMatchObject({ workspaceName: NAME });
    await sql`update workspace_invites set expires_at = now() - interval '1 second' where token = ${token}`;
    expect(await acceptInvite(db, people.guest, token)).toMatchObject({ ok: false });
    await sql`update workspace_invites set expires_at = now() + interval '1 day' where token = ${token}`;
    expect(await acceptInvite(db, people.guest, token)).toMatchObject({ ok: true });
  });

  it("keeps its subscription and its open checkout, also once the purge has run", async () => {
    await fill();
    const paid = () => Promise.all([db.select().from(billingSubscriptions), db.select().from(billingCheckouts), db.select().from(billingOpenCheckouts)]);
    const before = await paid();
    expect(before.map((rows) => rows.map((r) => r.workspaceId))).toEqual([[doomed], [doomed], [doomed]]);
    await remove();
    expect(await restore()).toEqual({ ok: true });
    expect(await purgeOneWorkspace(db)).toBeNull();
    expect(await paid()).toEqual(before);
  });

  it("leaves one log line, with the workspace's id and no name", async () => {
    await remove();
    await restore();
    expect(lines.map((l) => JSON.parse(l) as unknown)).toEqual([expect.objectContaining({ evt: "workspace_restored", workspaceId: doomed })]);
    expect(lines[0]).not.toContain(people.owner.id);
    expect(lines[0]).not.toContain(NAME);
  });

  it("works until the last minute", async () => {
    await setDate("1 minute");
    expect(await restore()).toEqual({ ok: true });
    expect(await dateOf()).toBeNull();
  });

  it("asked again, in a tab that still lists it, opens it", async () => {
    const other = await signIn(people.owner);
    await remove();
    await restore();
    expect(await restore(other)).toEqual({ ok: true });
    expect(await activeOf(other)).toBe(doomed);
    expect(lines).toHaveLength(1);
  });

  it("asked twice at the same moment, restores it once and opens it for both", async () => {
    await remove();
    expect(await Promise.all([restore(), restore()])).toEqual([{ ok: true }, { ok: true }]);
    expect(lines).toHaveLength(1);
  });

  it("can be deleted again, for another 14 days", async () => {
    await setDate("1 minute");
    await restore();
    await remove();
    expect((await dateOf())!.getTime()).toBeGreaterThan(Date.now() + 13 * DAY);
  });
});

describe("a refusal says the same to everyone and changes nothing", () => {
  it("an admin, a member and a stranger", async () => {
    await remove();
    for (const p of [people.admin, people.member, people.guest]) await refused(await signIn(p));
  });

  it("the same people once it is live", async () => {
    for (const p of [people.admin, people.member, people.guest]) await refused(await signIn(p));
  });

  it("an admin here who owns another deleted workspace", async () => {
    const mine = await createWorkspace(db, people.admin.id, "Mine Co");
    await setDate("3 days", mine);
    await remove();
    await refused(await signIn(people.admin));
  });

  it("a former owner", async () => {
    await remove();
    await setRole(people.owner, "admin");
    await refused(owner);
  });

  it.each(["", "x", crypto.randomUUID(), "' or true --"])("an id that names nothing: %j", (id) => refused(owner, id));

  it("the owner, once the date has passed", async () => {
    await setDate("-1 second");
    await refused(owner);
  });
});

describe("while the purge runs", () => {
  it("a workspace that has lost rows never comes back, whichever batch is next", async () => {
    await setDate("-1 second");
    // One row per run: the first has its budget spent after one batch.
    for (let left = true; left; ) {
      await refused(owner);
      left = (await purgeOneWorkspace(db, { batch: 1, budgetMs: 0 }))?.done === false;
    }
    expect(await db.$count(workspaces)).toBe(0);
    await refused(owner);
  });

  it("a restore that waits for the workspace's row past its date is refused", async () => {
    await setDate("1500 milliseconds");
    const answer = await whileHeld(
      sql,
      // What a batch does: it locks the row without changing it, and deletes rows of others.
      (tx) => tx`select 1 from workspaces where id = ${doomed} for no key update`,
      () => restore(),
      async (_pid, holder) => {
        await holder`select pg_sleep_until(purge_at) from workspaces where id = ${doomed}`;
        await holder`delete from workspace_members where workspace_id = ${doomed} and user_id = ${people.member.id}`;
      },
    );
    expect(answer).toEqual(REFUSED);
    expect(await dateOf()).not.toBeNull();
    expect(await activeOf(owner)).toBeNull();
  });

  it("a restored workspace is not purged", async () => {
    await remove();
    await restore();
    expect(await purgeOneWorkspace(db)).toBeNull();
  });
});

describe("the role that counts is the one held once the locks are ours", () => {
  it("an owner who is replaced while the request waits for the workspace", async () => {
    await remove();
    const answer = await whileHeld(
      sql,
      (tx) => tx`select 1 from workspaces where id = ${doomed} for no key update`,
      () => restore(),
      async (_pid, holder) => void (await holder`update workspace_members set role = 'admin' where workspace_id = ${doomed} and user_id = ${people.owner.id}`),
    );
    expect(answer).toEqual(REFUSED);
    expect(await dateOf()).not.toBeNull();
  });

  it("an owner whose replacement is not committed yet", async () => {
    await remove();
    const answer = await whileHeld(sql, (tx) => tx`update workspace_members set role = 'admin' where workspace_id = ${doomed} and user_id = ${people.owner.id}`, () => restore());
    expect(answer).toEqual(REFUSED);
    expect(await dateOf()).not.toBeNull();
  });
});

describe("an owner who then deletes their account", () => {
  it("leaves a shared workspace that nobody can restore: its date stands", async () => {
    await remove();
    const date = await dateOf();
    expect(await deleteAccount(owner)).toEqual({ ok: true });
    for (const d of [owner, await signIn(people.admin), await signIn(people.member)]) {
      expect(await listed(d)).toEqual([]);
      await refused(d);
    }
    expect(await dateOf()).toEqual(date);
  });

  it("can't restore it from another tab behind the deletion", async () => {
    await remove();
    const other = await signIn(people.owner);
    const held = await holdRow(sql, "session", other.session.sessionId);
    const deleting = deleteAccount(owner);
    await untilBlockedBy(sql, held.pid, 1);
    const restoring = restore(other);
    await untilBlockedBy(sql, held.pid, 2);
    await held.release();
    expect(await deleting).toEqual({ ok: true });
    expect(await restoring).toEqual(REFUSED);
    expect(await dateOf()).not.toBeNull();
  });

  it("is refused when the restore came first: they own a shared workspace again", async () => {
    await remove();
    let deleting: ReturnType<typeof deleteAccount> | undefined;
    await sql.begin(async (tx) => {
      // The restore as it stands just before its commit.
      await tx`select 1 from workspaces where id = ${doomed} for no key update`;
      await tx`update workspaces set purge_at = null where id = ${doomed}`;
      const [me] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
      deleting = deleteAccount(owner);
      deleting.catch(() => {}); // awaited below
      await untilBlockedBy(sql, me!.pid, 1);
    });
    expect(await deleting).toMatchObject({ ok: false, code: "owns-shared", workspaces: [{ id: doomed }] });
  });
});

describe("the action", () => {
  const form = (workspaceId: string) => {
    const f = new FormData();
    f.set("workspaceId", workspaceId);
    return f;
  };

  it("restores for the person of the session, whoever the form names", async () => {
    await remove();
    signedIn.session = (await signIn(people.admin)).session;
    const asOwner = form(doomed);
    asOwner.set("userId", people.owner.id);
    expect(await restoreWorkspaceAction(asOwner)).toEqual(REFUSED);
    signedIn.session = owner.session;
    expect(await restoreWorkspaceAction(form(doomed))).toEqual({ ok: true });
    expect(await dateOf()).toBeNull();
  });

  it("goes to the login without a session, and without a field it is refused", async () => {
    await remove();
    signedIn.session = owner.session;
    expect(await restoreWorkspaceAction(new FormData())).toEqual(REFUSED);
    signedIn.session = null;
    await expect(restoreWorkspaceAction(form(doomed))).rejects.toThrow("redirect /login");
    expect(await dateOf()).not.toBeNull();
  });
});
