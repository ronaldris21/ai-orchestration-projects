// CLK-447: what else can happen at the moment an account is deleted. Each case forces one order with a held row: the
// deletion has its locks and waits for a session row, and the other request comes in behind it, or the other way round.
import { eq, isNull } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import type { Context } from "@/server/context";
import { type AccountDb, changes, contextOf, deleteAccount, type Device, openAccountDb, PASSWORD, type Person, secondsAgo, signIn, signUp, snapshot } from "./helpers/account-db";
import { holdRow, parkVerify, untilBlockedBy, whileHeld } from "./helpers/barrier";

const current = vi.hoisted(() => ({ ctx: null as Context | null }));
vi.mock("@/server/context", () => ({ getContext: async () => current.ctx }));
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => {}, delete: () => {} }) }));

const { acceptInviteForSession, createWorkspaceForSession, updateMyProfile } = await import("@/server/account");
const { getAuth } = await import("@/server/auth");
const { changeRole, removeMember, renameWorkspace } = await import("@/server/members");
const { changeMyPassword } = await import("@/server/sessions");
const { createEntry, deleteEntry, entryTransaction, restoreEntry, startTimer } = await import("@/server/time-entries");
const { createWorkspace } = await import("@/server/workspaces");
const { logIn } = await import("@/app/(auth)/actions");

const { account, session, timeEntries, user, workspaceInvites, workspaceMembers, workspaces } = schema;

let own: AccountDb;
let sql: AccountDb["sql"];
let db: AccountDb["db"];
let zelda: Person;
let olga: Person;
let team: string;
beforeAll(async () => {
  own = await openAccountDb();
  ({ sql, db } = own);
});
afterAll(async () => {
  await own?.close();
});
beforeEach(async () => {
  vi.spyOn(process.stderr, "write").mockReturnValue(true);
  await sql`truncate "user", workspaces, verification, login_attempts cascade`;
  zelda = await signUp(own, "Zelda Quillfeather");
  olga = await signUp(own, "Olga Owner");
  team = await createWorkspace(db, olga.id, "Team Co");
  await db.insert(workspaceMembers).values({ workspaceId: team, userId: zelda.id, role: "admin" });
});
afterEach(() => {
  vi.restoreAllMocks();
});

type Settled = { value: unknown } | { error: unknown };
const settled = (p: Promise<unknown>): Promise<Settled> => p.then((value) => ({ value }), (error: unknown) => ({ error }));

/** Starts the deletion, stops it once it holds all its locks, starts `late` behind it, and lets both finish. */
async function whileDeleting(late: (device: Device) => Promise<unknown>) {
  const [device, other] = [await signIn(zelda), await signIn(zelda)];
  const held = await holdRow(sql, "session", other.session.sessionId);
  const deleting = settled(deleteAccount(device));
  await untilBlockedBy(sql, held.pid, 1);
  const pending = settled(late(device));
  await Promise.race([pending, untilBlockedBy(sql, held.pid, 2)]);
  await held.release();
  expect(await deleting).toEqual({ value: { ok: true } });
  return pending;
}

const person = async () => (await db.select().from(user).where(eq(user.id, zelda.id)))[0]!;
const memberships = () => db.select().from(workspaceMembers).where(eq(workspaceMembers.userId, zelda.id));
const sessions = () => db.select().from(session).where(eq(session.userId, zelda.id));
const runningTimers = () => db.select().from(timeEntries).where(isNull(timeEntries.endedAt));
async function invite(workspaceId: string, email: string, by: Person) {
  const token = crypto.randomUUID();
  await db.insert(workspaceInvites).values({ workspaceId, email, token, invitedBy: by.id, expiresAt: new Date(Date.now() + 3_600_000) });
  return token;
}
async function login(email: string) {
  const form = new FormData();
  form.set("email", email);
  form.set("password", PASSWORD);
  return logIn(undefined, form);
}

describe("a request of the same person behind the deletion", () => {
  it("a profile save does not bring the name back", async () => {
    const saved = await whileDeleting((d) => updateMyProfile(d.session, { name: "Zelda Quillfeather", timezone: "Asia/Tokyo", ...DEFAULT_PREFERENCES }));
    expect(saved).toEqual({ value: undefined });
    expect(await person()).toMatchObject({ name: `Deleted person ${zelda.id.slice(0, 4)}`, timezone: "UTC" });
  });

  it("a timer does not start", async () => {
    current.ctx = contextOf(zelda, team, "admin");
    expect(await whileDeleting(() => startTimer({ description: "late" }))).toEqual({ error: expect.any(Error) as Error });
    expect(await db.$count(timeEntries)).toBe(0);
  });

  const added = { startAt: secondsAgo(7200), endAt: secondsAgo(3600) };
  it.each([
    ["an entry they add by hand", () => contextOf(zelda, team, "admin"), () => createEntry(added)],
    ["an entry an admin adds for them", () => contextOf(olga, team, "owner"), () => entryTransaction((writes) => writes.create(added), zelda.id)],
  ])("%s is not saved", async (_, as, add) => {
    current.ctx = as();
    expect(await whileDeleting(add)).toMatchObject({ value: { ok: false, code: "not_found" } });
    expect(await db.$count(timeEntries)).toBe(0);
  });

  it("a timer whose start came first is waited for, and stopped", async () => {
    current.ctx = contextOf(zelda, team, "admin");
    const [project] = await db.insert(schema.projects).values({ workspaceId: team, name: "Held", color: "#03a9f4" }).returning();
    const device = await signIn(zelda);
    let deleting: Promise<Settled> | undefined;
    // The start has the timer lock and waits for its project. Without that lock the deletion would find no timer to stop.
    const started = await whileHeld(
      sql,
      (tx) => tx`select 1 from projects where id = ${project!.id} for update`,
      () => startTimer({ description: "just before", projectId: project!.id }),
      async (starting) => {
        deleting = settled(deleteAccount(device));
        await untilBlockedBy(sql, starting, 1);
      },
    );
    expect(started).toMatchObject({ ok: true });
    expect(await deleting).toEqual({ value: { ok: true } });
    expect(await runningTimers()).toEqual([]);
  });

  it("an admin's undo does not bring their running timer back, and is answered as for somebody who left", async () => {
    current.ctx = contextOf(olga, team, "owner");
    const [running] = await db.insert(timeEntries).values({ workspaceId: team, userId: zelda.id, startedAt: secondsAgo(60) }).returning();
    const deleted = await deleteEntry(running!.id);
    const token = deleted.ok ? deleted.value.undoToken : "";
    expect(await whileDeleting(() => restoreEntry(token))).toEqual({ value: { ok: false, code: "not_found", error: "This delete can no longer be undone." } });
    expect(await runningTimers()).toEqual([]);
  });

  it("a workspace is not created", async () => {
    expect(await whileDeleting((d) => createWorkspaceForSession(d.session, "Late Co"))).toEqual({ error: expect.any(Error) as Error });
    expect((await db.select().from(workspaces)).map((w) => w.name)).toEqual(["Team Co"]);
  });

  it("an invite made meanwhile can't be accepted", async () => {
    const elsewhere = await createWorkspace(db, olga.id, "Elsewhere Co");
    const late = await whileDeleting(async (d) => acceptInviteForSession(d.session, await invite(elsewhere, zelda.email, olga)));
    expect(late).toMatchObject({ value: { ok: false, error: expect.stringContaining("invalid or has expired") as string } });
    expect(await memberships()).toEqual([]);
  });

  it("a second deletion finds the session ended and changes nothing more", async () => {
    let first: Record<string, string[]> | undefined;
    const second = await whileDeleting(async (d) => {
      const answer = await deleteAccount(d);
      first = await snapshot(sql);
      return answer;
    });
    expect(second).toEqual({ value: { ok: false, code: "session-ended" } });
    expect(await person()).toMatchObject({ name: `Deleted person ${zelda.id.slice(0, 4)}` });
    expect(changes(first!, await snapshot(sql))).toEqual({});
  });

  it("a password change finds the session ended", async () => {
    const next = "a brand new passphrase";
    const late = await whileDeleting((d) => changeMyPassword(d.session, { currentPassword: PASSWORD, newPassword: next, confirmPassword: next }, { headers: d.headers, ip: null }));
    expect(late).toEqual({ value: { ok: false, error: "session-ended" } });
    expect([await db.$count(account, eq(account.userId, zelda.id)), await sessions()]).toEqual([0, []]);
  });
});

describe("a login at the same moment", () => {
  const REFUSED = { value: { error: "Invalid email or password." } };

  it("that had the password accepted before is refused, and leaves no session", async () => {
    const device = await signIn(zelda);
    const parked = parkVerify((await getAuth().$context).password);
    const late = settled(login(zelda.email));
    await parked.reached;
    expect(await deleteAccount(device)).toEqual({ ok: true });
    parked.release();
    expect(await late).toEqual(REFUSED);
    expect(await sessions()).toEqual([]);
  });

  it("whose session waits for the deletion is refused, and leaves no session", async () => {
    expect(await whileDeleting(() => login(zelda.email))).toEqual(REFUSED);
    expect(await sessions()).toEqual([]);
  });

  // Google and the emailed link open a session without a password, so no credential check stands behind them.
  it("without a password leaves no session either", async () => {
    const { internalAdapter } = await getAuth().$context;
    expect(await whileDeleting(() => internalAdapter.createSession(zelda.id))).toEqual({ error: expect.objectContaining({ statusCode: 401 }) as Error });
    expect(await sessions()).toEqual([]);
    expect(await internalAdapter.createSession(olga.id)).toMatchObject({ userId: olga.id });
  });
});

describe("somebody else's change at the same moment", () => {
  it("who accepts an invite to the person's own workspace is counted: nothing is deleted", async () => {
    const solo = await createWorkspace(db, zelda.id, "Solo Co");
    const friend = await signUp(own, "Friend Joining");
    const token = await invite(solo, friend.email, zelda);
    const [invited] = await db.select().from(workspaceInvites).where(eq(workspaceInvites.token, token));
    const [device, theirs] = [await signIn(zelda), await signIn(friend)];
    let deleting: Promise<Settled> | undefined;
    // The accept holds the sender's membership and waits for the invite; the deletion waits for that membership.
    const joined = await whileHeld(
      sql,
      (tx) => tx`select 1 from workspace_invites where id = ${invited!.id} for update`,
      () => acceptInviteForSession(theirs.session, token),
      async (accepting) => {
        deleting = settled(deleteAccount(device));
        await untilBlockedBy(sql, accepting, 1);
      },
    );
    expect(joined).toEqual({ ok: true, value: { workspaceId: solo } });
    expect(await deleting).toEqual({ value: { ok: false, code: "owns-shared", workspaces: [{ id: solo, name: "Solo Co", others: 1 }] } });
    expect(await person()).toMatchObject({ name: zelda.name, email: zelda.email, deletedAt: null });
  });

  it("a workspace the person creates meanwhile is found: nothing is deleted until the page has listed it", async () => {
    const device = await signIn(zelda);
    const late = crypto.randomUUID();
    const deleted = await whileHeld(
      sql,
      async (tx) => {
        await tx`select 1 from "user" where id = ${zelda.id} for key share`;
        await tx`insert into workspaces (id, name) values (${late}, 'Late Co')`;
        await tx`insert into workspace_members (workspace_id, user_id, role) values (${late}, ${zelda.id}, 'owner')`;
      },
      () => deleteAccount(device),
    );
    const lateCo = async () => (await db.select().from(workspaces).where(eq(workspaces.id, late)))[0]!;
    expect(deleted).toEqual({ ok: false, code: "page-outdated" });
    expect(await person()).toMatchObject({ name: zelda.name, email: zelda.email, deletedAt: null });
    expect([(await lateCo()).purgeAt, (await memberships()).length]).toEqual([null, 2]);

    expect(await deleteAccount(device)).toEqual({ ok: true });
    expect((await lateCo()).purgeAt).not.toBeNull();
    expect(await memberships()).toEqual([]);
  });

  it.each([
    ["a role change", () => changeRole(db, contextOf(olga, team, "owner"), zelda.id, "member"), { ok: false, code: "not_found" }],
    ["a removal", () => removeMember(db, contextOf(olga, team, "owner"), zelda.id), { ok: false, code: "not_found" }],
    ["a change of settings", () => renameWorkspace(db, contextOf(zelda, team, "admin"), "Renamed"), { ok: false }],
  ])("%s waits for the deletion, then finds the person gone", async (_, change, answer) => {
    expect(await whileDeleting(change)).toMatchObject({ value: answer });
    expect((await db.select().from(workspaces)).map((w) => w.name)).toEqual(["Team Co"]);
    expect(await memberships()).toEqual([]);
  });

  it("a removal that came first is waited for, and both finish", async () => {
    await invite(team, zelda.email, olga);
    const device = await signIn(zelda);
    let deleting: Promise<Settled> | undefined;
    // The removal holds both memberships and waits for the invite. A deletion that took the invites first would cross it.
    const removed = await whileHeld(
      sql,
      (tx) => tx`select 1 from workspace_invites where email = ${zelda.email} for update`,
      () => removeMember(db, contextOf(olga, team, "owner"), zelda.id),
      async (removing) => {
        deleting = settled(deleteAccount(device));
        await untilBlockedBy(sql, removing, 1);
      },
    );
    expect(removed).toEqual({ ok: true, value: undefined });
    expect(await deleting).toEqual({ value: { ok: true } });
  });

  it("two people of one workspace: both are deleted, each with their own rows", async () => {
    const bob = await signUp(own, "Bob Gone");
    await db.insert(workspaceMembers).values({ workspaceId: team, userId: bob.id });
    const devices = [await signIn(zelda), await signIn(bob)];
    expect(await Promise.all(devices.map((d) => deleteAccount(d)))).toEqual([{ ok: true }, { ok: true }]);
    const names = (await db.select().from(user)).map((u) => u.name).sort();
    expect(names).toEqual([zelda, bob].map((p) => `Deleted person ${p.id.slice(0, 4)}`).concat(olga.name).sort());
    expect((await db.select().from(workspaceMembers)).map((m) => m.userId)).toEqual([olga.id]);
  });

  it("the owner can't go while the last other person's deletion isn't finished, and can once it is", async () => {
    const owner = await signIn(olga);
    expect(await whileDeleting(() => deleteAccount(owner))).toEqual({ value: { ok: false, code: "owns-shared", workspaces: [{ id: team, name: "Team Co", others: 1 }] } });
    expect(await deleteAccount(owner)).toEqual({ ok: true });
  });
});

describe("a deletion that is cut or crossed", () => {
  it("whose connection is lost in the middle changes nothing, and works the next time", async () => {
    await db.insert(timeEntries).values({ workspaceId: team, userId: zelda.id, startedAt: secondsAgo(60) });
    await createWorkspace(db, zelda.id, "Solo Co");
    await invite(team, zelda.email, olga);
    const [device, other] = [await signIn(zelda), await signIn(zelda)];
    const before = await snapshot(sql);
    const held = await holdRow(sql, "session", other.session.sessionId);
    const deleting = settled(deleteAccount(device));
    const [pid] = await untilBlockedBy(sql, held.pid, 1);
    await sql`select pg_terminate_backend(${pid!}::int)`;
    expect(await deleting).toEqual({ error: expect.any(Error) as Error });
    await held.release();
    expect(changes(before, await snapshot(sql))).toEqual({});
    expect(await deleteAccount(device)).toEqual({ ok: true });
  });

  it("whose password changed after it was checked is refused, and changes nothing", async () => {
    const device = await signIn(zelda);
    const parked = parkVerify((await getAuth().$context).password);
    const deleting = deleteAccount(device);
    await parked.reached;
    await sql`update account set password = 'another hash' where user_id = ${zelda.id}`;
    const before = await snapshot(sql);
    parked.release();
    expect(await deleting).toEqual({ ok: false, code: "session-ended" });
    expect(changes(before, await snapshot(sql))).toEqual({});
  });

  it("whose session was ended after the password was checked is refused, and changes nothing", async () => {
    const device = await signIn(zelda);
    const parked = parkVerify((await getAuth().$context).password);
    const deleting = deleteAccount(device);
    await parked.reached;
    await sql`delete from session where id = ${device.session.sessionId}`;
    const before = await snapshot(sql);
    parked.release();
    expect(await deleting).toEqual({ ok: false, code: "session-ended" });
    expect(changes(before, await snapshot(sql))).toEqual({});
  });

  it("gives up after a few seconds on a row that stays held: busy, nothing changed", async () => {
    const [device, other] = [await signIn(zelda), await signIn(zelda)];
    const before = await snapshot(sql);
    const held = await holdRow(sql, "session", other.session.sessionId);
    const started = Date.now();
    expect(await deleteAccount(device)).toEqual({ ok: false, code: "busy" });
    // Under the 15 s an app statement may take.
    expect(Date.now() - started).toBeLessThan(10_000);
    await held.release();
    expect(changes(before, await snapshot(sql))).toEqual({});
  });

  it("answers busy when Postgres ends it over a deadlock", async () => {
    const [device, other] = [await signIn(zelda), await signIn(zelda)];
    const before = await snapshot(sql);
    const answer = await whileHeld(
      sql,
      async (tx) => {
        await tx`set local deadlock_timeout = '30s'`;
        await tx`select 1 from session where id = ${other.session.sessionId} for update`;
      },
      () => deleteAccount(device),
      // Nothing in the app takes these two in this order. Only the deletion looks for the circle.
      async (_, holder) => void (await holder`select 1 from "user" where id = ${zelda.id} for update`),
    );
    expect(answer).toEqual({ ok: false, code: "busy" });
    expect(changes(before, await snapshot(sql))).toEqual({});
  });
});
