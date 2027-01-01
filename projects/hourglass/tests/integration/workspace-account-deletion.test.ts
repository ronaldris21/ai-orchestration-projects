// CLK-445 and CLK-447: deleting a workspace and deleting an account, one after the other and at the same moment. Each
// race is forced with a held row, and a deadlock between the two would show as "busy" or as an error.
import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { type AccountDb, contextOf, deleteAccount, type Device, openAccountDb, type Person, secondsAgo, signIn, signUp } from "./helpers/account-db";
import { holdRow, untilBlockedBy } from "./helpers/barrier";

vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => {}, delete: () => {} }) }));

const { planAccountDeletion } = await import("@/server/account-deletion");
const { createWorkspace } = await import("@/server/workspaces");
const { deleteWorkspace } = await import("@/server/workspace-deletion");

const { timeEntries, workspaceMembers, workspaces } = schema;
const DAY = 24 * 60 * 60 * 1000;
const OK = { ok: true };
const FORBIDDEN = { ok: false, code: "forbidden", error: "Only the owner can delete a workspace." };

let own: AccountDb;
let sql: AccountDb["sql"];
let db: AccountDb["db"];
let olga: Person;
let mia: Person;
let solo: string;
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
  olga = await signUp(own, "Olga Owner");
  mia = await signUp(own, "Mia Member");
  solo = await createWorkspace(db, olga.id, "Solo Co");
  team = await createWorkspace(db, olga.id, "Team Co");
  await db.insert(workspaceMembers).values({ workspaceId: team, userId: mia.id, role: "member" });
});
afterEach(() => {
  vi.restoreAllMocks();
});

const remove = (id: string, name: string) => deleteWorkspace(db, contextOf(olga, id, "owner"), { workspaceId: id, name });
/** How far ahead the workspace's date is, in ms. Null without one. */
async function ahead(id: string): Promise<number | null> {
  const [row] = await db.select().from(workspaces).where(eq(workspaces.id, id));
  return row!.purgeAt && row!.purgeAt.getTime() - Date.now();
}
const inTwoWeeks = (ms: number | null) => ms !== null && Math.abs(ms - 14 * DAY) < 60_000;
const inAMinute = (ms: number | null) => ms !== null && ms > 0 && ms <= 60_000;

/** Holds the workspace's row, queues `first` and then `second` behind it, and lets them go in that order. */
async function inOrder<A, B>(workspaceId: string, first: () => Promise<A>, second: () => Promise<B>): Promise<[A, B]> {
  let both: Promise<[A, B]> | undefined;
  await sql.begin(async (holder) => {
    const [me] = await holder<{ pid: number }[]>`select pg_backend_pid() as pid from workspaces where id = ${workspaceId} for no key update`;
    const one = first();
    await untilBlockedBy(sql, me!.pid, 1);
    both = Promise.all([one, second()]);
    both.catch(() => {}); // awaited below
    await untilBlockedBy(sql, me!.pid, 2);
  });
  return both!;
}

describe("one after the other", () => {
  it("a shared workspace that was deleted no longer keeps its owner from deleting the account, and keeps its date", async () => {
    const device = await signIn(olga);
    expect(await deleteAccount(device)).toMatchObject({ ok: false, code: "owns-shared" });
    expect(await remove(team, "Team Co")).toEqual(OK);
    expect(await planAccountDeletion(db, olga.id)).toEqual({ blocking: [], goes: [{ id: solo, name: "Solo Co", others: 0 }], stays: [] });
    expect(await deleteAccount(device)).toEqual(OK);
    expect(inTwoWeeks(await ahead(team))).toBe(true);
    expect(inAMinute(await ahead(solo))).toBe(true);
  });

  it("a workspace owned alone that was deleted before the account keeps its date too", async () => {
    await db.delete(workspaces).where(eq(workspaces.id, team));
    expect(await remove(solo, "Solo Co")).toEqual(OK);
    expect(await deleteAccount(await signIn(olga))).toEqual(OK);
    expect(inTwoWeeks(await ahead(solo))).toBe(true);
  });
});

describe("the owner's two deletions at the same moment", () => {
  let device: Device;
  beforeEach(async () => {
    device = await signIn(olga);
  });

  it("the shared workspace first: both go through", async () => {
    expect(await inOrder(team, () => remove(team, "Team Co"), () => deleteAccount(device))).toEqual([OK, OK]);
    expect(inTwoWeeks(await ahead(team))).toBe(true);
  });

  it("the account first: it is refused over the shared workspace, which is then deleted", async () => {
    const [account, workspace] = await inOrder(team, () => deleteAccount(device), () => remove(team, "Team Co"));
    expect(account).toMatchObject({ ok: false, code: "owns-shared" });
    expect(workspace).toEqual(OK);
    expect(await ahead(solo)).toBeNull();
  });

  it("the account first, over a workspace owned alone: it goes with the account, and the second finds nothing to delete", async () => {
    await db.delete(workspaces).where(eq(workspaces.id, team));
    expect(await inOrder(solo, () => deleteAccount(device), () => remove(solo, "Solo Co"))).toEqual([OK, FORBIDDEN]);
    expect(inAMinute(await ahead(solo))).toBe(true);
  });
});

describe("a member deletes the account while the owner deletes the workspace, and the member's timer runs in it", () => {
  const start = async (p: Person, ago: number) => (await db.insert(timeEntries).values({ workspaceId: team, userId: p.id, startedAt: secondsAgo(ago) }).returning())[0]!.id;
  const entry = async (id: string) => (await db.select().from(timeEntries).where(eq(timeEntries.id, id)))[0]!;

  it("the account first", async () => {
    const timer = await start(mia, 90);
    const [device, other] = [await signIn(mia), await signIn(mia)];
    const held = await holdRow(sql, "session", other.session.sessionId);
    const account = deleteAccount(device);
    await untilBlockedBy(sql, held.pid, 1);
    const workspace = remove(team, "Team Co");
    await untilBlockedBy(sql, held.pid, 2);
    await held.release();
    expect(await Promise.all([account, workspace])).toEqual([OK, OK]);
    expect((await entry(timer)).durationSeconds).toBeGreaterThanOrEqual(90);
    expect(inTwoWeeks(await ahead(team))).toBe(true);
  });

  it("the workspace first", async () => {
    const [timer, last] = [await start(mia, 90), await start(olga, 90)];
    const device = await signIn(mia);
    let both: Promise<unknown[]> | undefined;
    // The workspace's deletion has stopped Mia's timer and waits for the next one.
    await sql.begin(async (holder) => {
      const [me] = await holder<{ pid: number }[]>`select pg_backend_pid() as pid from time_entries where id = ${last} for update`;
      const workspace = remove(team, "Team Co");
      await untilBlockedBy(sql, me!.pid, 1);
      both = Promise.all([workspace, deleteAccount(device)]);
      both.catch(() => {}); // awaited below
      await untilBlockedBy(sql, me!.pid, 2);
    });
    expect(await both).toEqual([OK, OK]);
    expect((await entry(timer)).endedAt).not.toBeNull();
    expect(inTwoWeeks(await ahead(team))).toBe(true);
  });
});
