// CLK-357: an invite works only while its sender may still give that role, and there is one pending invite per
// membership. Date is not faked here: `untilBlockedBy` gives up by the clock, so a frozen one would leave a wrong change
// unnoticed. Every row read belongs to the test's own workspaces.
import { randomBytes } from "node:crypto";
import postgres from "postgres";
import { afterAll, afterEach, beforeEach, describe, expect, inject, it, vi } from "vitest";
import type { TeamContext } from "@/server/members";
import { untilBlockedBy, whileHeld } from "./helpers/barrier";

const url = inject("databaseUrl");
process.env.DATABASE_URL = url;

const { acceptInvite, createInvite, keepInvite, listInvites, previewInvite, revokeInvite } = await import("@/server/invites");
const { changeRole, removeMember } = await import("@/server/members");
const { invitedEmailFor } = await import("@/server/signup");
const { getDb } = await import("@/db/client");

// One connection holds the lock, the other watches. The app's calls go through getDb(), which cuts a statement at 15 s.
const sql = postgres(url, { max: 2, onnotice: () => {} });
afterAll(() => sql.end());
beforeEach(() => void vi.stubEnv("APP_ENV", "testing"));
afterEach(() => void vi.unstubAllEnvs());

const UNAVAILABLE = { ok: false, error: "This invite link is invalid or has expired. Ask your workspace admin for a new one." };
const NOT_FOUND = { ok: false, error: "Invite not found." };

type Role = TeamContext["role"];
type Person = { id: string; email: string };

async function makePerson(ws?: string, role?: Role, name = "Person"): Promise<Person> {
  const id = crypto.randomUUID();
  const person = { id, email: `${id}@example.test` };
  await sql`insert into "user" (id, name, email) values (${id}, ${name}, ${person.email})`;
  if (ws && role) await sql`insert into workspace_members (workspace_id, user_id, role) values (${ws}, ${id}, ${role})`;
  return person;
}

const makeWorkspace = async () => (await sql<{ id: string }[]>`insert into workspaces (name) values ('Invite Co') returning id`)[0]!.id;

/** A workspace of this test's own with an owner, an admin, and someone who is not in it yet. */
async function fixture() {
  const ws = await makeWorkspace();
  const owner = await makePerson(ws, "owner", "Olga Owner");
  const admin = await makePerson(ws, "admin", "Ada Admin");
  const invitee = await makePerson();
  return { ws, owner, admin, invitee };
}
type Fixture = Awaited<ReturnType<typeof fixture>>;

/** The context getContext() would build for someone who held `role` when their request started. */
const ctx = (ws: string, person: Person, role: Role): TeamContext => ({ user: { id: person.id }, workspace: { id: ws }, role });
const ownerCtx = (fx: Fixture) => ctx(fx.ws, fx.owner, "owner");

type Invite = { id: string; token: string; email: string };

/** An invite row as the database holds it: times default to now and a week from now. */
async function invite(
  ws: string,
  email: string,
  by: Person | null,
  { id = crypto.randomUUID(), role = "member" as Role, created = null as Date | null, accepted = null as Date | null, expires = null as Date | null } = {},
): Promise<Invite> {
  const token = randomBytes(24).toString("base64url");
  await sql`
    insert into workspace_invites (id, workspace_id, email, role, token, invited_by, created_at, expires_at, accepted_at)
    values (${id}, ${ws}, ${email}, ${role}, ${token}, ${by?.id ?? null},
      coalesce(${created}::timestamptz, now()), coalesce(${expires}::timestamptz, now() + interval '7 days'), ${accepted})`;
  return { id, token, email };
}

const accept = (person: Person, inv: Invite) => acceptInvite(getDb(), person, inv.token);
const demote = (fx: Fixture) => changeRole(getDb(), ownerCtx(fx), fx.admin.id, "member");
const remove = (fx: Fixture, person: Person) => removeMember(getDb(), ownerCtx(fx), person.id);
const DONE = { ok: true, value: undefined };

const roleOf = async (ws: string, person: Person) =>
  (await sql<{ role: Role }[]>`select role from workspace_members where workspace_id = ${ws} and user_id = ${person.id}`)[0]?.role;
const rowOf = async (inv: Invite) => (await sql`select * from workspace_invites where id = ${inv.id}`)[0];
const listed = async (fx: Fixture) => listInvites(getDb(), ownerCtx(fx));
const listedOne = async (fx: Fixture, inv: Invite) => (await listed(fx)).find((i) => i.id === inv.id);

/** The invite page, the list and accept all answer that this invite is not there, and nobody joins. */
async function expectNotPending(fx: Fixture, person: Person, inv: Invite) {
  expect(await previewInvite(getDb(), inv.token)).toBeNull();
  expect(await listedOne(fx, inv)).toBeUndefined();
  expect(await accept(person, inv)).toEqual(UNAVAILABLE);
  expect(await roleOf(fx.ws, person)).toBeUndefined();
}

const holdInvite = (inv: Invite) => (tx: postgres.TransactionSql) => tx`select 1 from workspace_invites where id = ${inv.id} for update`;
const tryLock = (inv: Invite) => sql`select 1 from workspace_invites where id = ${inv.id} for update nowait`;

/**
 * Two invites from the owner for one address, `lower` and `upper` by id. The higher id is inserted first, so the order
 * the rows sit in is not the order of their ids.
 */
async function twoInvites(fx: Fixture, upperRole: Role = "member") {
  const [low, high] = [crypto.randomUUID(), crypto.randomUUID()].sort();
  const upper = await invite(fx.ws, fx.invitee.email, fx.owner, { id: high, role: upperRole });
  const lower = await invite(fx.ws, fx.invitee.email, fx.owner, { id: low });
  return { lower, upper };
}

const LOSSES = [
  { loses: "is demoted by the owner", lose: demote },
  { loses: "is removed", lose: (fx: Fixture) => remove(fx, fx.admin) },
  { loses: "steps down", lose: (fx: Fixture) => changeRole(getDb(), ctx(fx.ws, fx.admin, "admin"), fx.admin.id, "member") },
  { loses: "leaves", lose: (fx: Fixture) => removeMember(getDb(), ctx(fx.ws, fx.admin, "admin"), fx.admin.id) },
] as const;

describe.each(LOSSES)("an invite whose sender $loses", ({ lose }) => {
  it.each(["admin", "member"] as const)("is refused when accepted, for the role %s, and adds no member", async (role) => {
    const fx = await fixture();
    const inv = await invite(fx.ws, fx.invitee.email, fx.admin, { role });
    expect(await lose(fx)).toEqual(DONE);
    expect(await accept(fx.invitee, inv)).toEqual(UNAVAILABLE);
    expect(await roleOf(fx.ws, fx.invitee)).toBeUndefined();
    expect(await previewInvite(getDb(), inv.token)).toBeNull();
    expect(await listedOne(fx, inv)).toMatchObject({ valid: false, senderId: fx.admin.id, senderName: "Ada Admin" });
  });
});

describe("an invite whose sender may still give the role", () => {
  it.each(["owner", "admin"] as const)("is accepted, sent by the %s", async (sender) => {
    const fx = await fixture();
    const inv = await invite(fx.ws, fx.invitee.email, fx[sender], { role: "admin" });
    expect(await listedOne(fx, inv)).toMatchObject({ valid: true, senderId: fx[sender].id });
    expect(await previewInvite(getDb(), inv.token)).toMatchObject({ email: fx.invitee.email, role: "admin" });
    expect(await accept(fx.invitee, inv)).toEqual({ ok: true, value: { workspaceId: fx.ws } });
    expect(await roleOf(fx.ws, fx.invitee)).toBe("admin");
  });

  it("never changes the role of someone who is already a member", async () => {
    const fx = await fixture();
    const inv = await invite(fx.ws, fx.admin.email, fx.owner, { role: "member" });
    expect(await accept(fx.admin, inv)).toEqual({ ok: true, value: { workspaceId: fx.ws } });
    expect(await roleOf(fx.ws, fx.admin)).toBe("admin");
  });

  it("is judged by the role in this workspace, not one held in another", async () => {
    const fx = await fixture();
    const inv = await invite(fx.ws, fx.invitee.email, fx.admin);
    const other = await makeWorkspace();
    await sql`insert into workspace_members (workspace_id, user_id, role) values (${other}, ${fx.admin.id}, 'admin')`;
    expect(await demote(fx)).toEqual(DONE);
    expect(await accept(fx.invitee, inv)).toEqual(UNAVAILABLE);
  });

  // A deleted account leaves `invited_by` null.
  it("an invite whose sender is unknown is not valid until an admin keeps it", async () => {
    const fx = await fixture();
    const inv = await invite(fx.ws, fx.invitee.email, null);
    expect(await listedOne(fx, inv)).toMatchObject({ valid: false, senderId: null, senderName: null });
    expect(await previewInvite(getDb(), inv.token)).toBeNull();
    expect(await accept(fx.invitee, inv)).toEqual(UNAVAILABLE);
    expect(await roleOf(fx.ws, fx.invitee)).toBeUndefined();

    expect(await keepInvite(getDb(), ctx(fx.ws, fx.admin, "admin"), inv.id)).toEqual(DONE);
    expect(await listedOne(fx, inv)).toMatchObject({ valid: true, senderId: fx.admin.id });
    expect(await accept(fx.invitee, inv)).toMatchObject({ ok: true });
  });

  it("turns the sign-up exemption for the invited address off once the sender may not invite", async () => {
    const fx = await fixture();
    const inv = await invite(fx.ws, fx.invitee.email, fx.admin);
    expect(await invitedEmailFor(inv.token)).toBe(fx.invitee.email);
    expect(await demote(fx)).toEqual(DONE);
    expect(await invitedEmailFor(inv.token)).toBeNull();
  });
});

describe("an accept and a change at the same moment", () => {
  it("waits for a demotion that is not committed yet, then refuses", async () => {
    const fx = await fixture();
    const inv = await invite(fx.ws, fx.invitee.email, fx.admin, { role: "admin" });
    const answer = await whileHeld(
      sql,
      (tx) => tx`update workspace_members set role = 'member' where workspace_id = ${fx.ws} and user_id = ${fx.admin.id}`,
      () => accept(fx.invitee, inv),
    );
    expect(answer).toEqual(UNAVAILABLE);
    expect(await roleOf(fx.ws, fx.invitee)).toBeUndefined();
  });

  it("makes a demotion wait for an accept that was already allowed", async () => {
    const fx = await fixture();
    const inv = await invite(fx.ws, fx.invitee.email, fx.admin);
    let demotion: ReturnType<typeof demote> | undefined;
    const answer = await whileHeld(sql, holdInvite(inv), () => accept(fx.invitee, inv), async (acceptPid) => {
      demotion = demote(fx);
      demotion.catch(() => {}); // awaited below
      await untilBlockedBy(sql, acceptPid, 1);
    });
    expect(answer).toMatchObject({ ok: true });
    expect(await demotion).toEqual(DONE);
    expect(await roleOf(fx.ws, fx.invitee)).toBe("member");
  });

  it("refuses an invite that is revoked while the accept waits", async () => {
    const fx = await fixture();
    const inv = await invite(fx.ws, fx.invitee.email, fx.owner);
    const answer = await whileHeld(sql, (tx) => tx`delete from workspace_invites where id = ${inv.id}`, () => accept(fx.invitee, inv));
    expect(answer).toEqual(UNAVAILABLE);
    expect(await roleOf(fx.ws, fx.invitee)).toBeUndefined();
  });

  it("refuses an invite whose sender changes while the accept waits, and takes it on the next try", async () => {
    const fx = await fixture();
    const inv = await invite(fx.ws, fx.invitee.email, fx.admin);
    const answer = await whileHeld(
      sql,
      (tx) => tx`update workspace_invites set invited_by = ${fx.owner.id} where id = ${inv.id}`,
      () => accept(fx.invitee, inv),
    );
    expect(answer).toEqual(UNAVAILABLE);
    expect(await accept(fx.invitee, inv)).toMatchObject({ ok: true });
  });

  it("gives one membership when two invites for one person are accepted at once", async () => {
    const fx = await fixture();
    const { lower: first, upper: second } = await twoInvites(fx, "admin");
    let other: ReturnType<typeof accept> | undefined;
    const one = await whileHeld(sql, holdInvite(first), () => accept(fx.invitee, first), async (firstPid) => {
      other = accept(fx.invitee, second);
      other.catch(() => {}); // awaited below
      await untilBlockedBy(sql, firstPid, 1);
    });
    expect([one, await other].filter((res) => res?.ok)).toHaveLength(1);
    expect(await sql`select 1 from workspace_members where workspace_id = ${fx.ws} and user_id = ${fx.invitee.id}`).toHaveLength(1);
  });

  // Both directions: locking one row before the others, whichever it is, passes one of these two and fails the other.
  it("locks the address's invites in id order when accepting: the lower one first", async () => {
    const fx = await fixture();
    const { lower, upper } = await twoInvites(fx);
    const answer = await whileHeld(sql, holdInvite(lower), () => accept(fx.invitee, upper), async () => {
      await expect(tryLock(upper)).resolves.toHaveLength(1);
    });
    expect(answer).toMatchObject({ ok: true });
  });

  it("locks the address's invites in id order when accepting: the higher one last", async () => {
    const fx = await fixture();
    const { lower, upper } = await twoInvites(fx);
    const answer = await whileHeld(sql, holdInvite(upper), () => accept(fx.invitee, lower), async () => {
      await expect(tryLock(lower)).rejects.toMatchObject({ code: "55P03" });
    });
    expect(answer).toMatchObject({ ok: true });
  });
});

describe("one pending invite per membership", () => {
  it("joining spends the other pending invites for that address in that workspace, and no others", async () => {
    const fx = await fixture();
    const elsewhere = await fixture();
    const first = await invite(fx.ws, fx.invitee.email, fx.owner);
    const second = await invite(fx.ws, fx.invitee.email, fx.owner, { role: "admin" });
    const otherAddress = await invite(fx.ws, `other-${fx.invitee.email}`, fx.owner);
    const otherWorkspace = await invite(elsewhere.ws, fx.invitee.email, elsewhere.owner);

    expect(await accept(fx.invitee, first)).toMatchObject({ ok: true });
    expect((await rowOf(second))?.accepted_at).not.toBeNull();
    expect((await rowOf(otherAddress))?.accepted_at).toBeNull();
    expect((await rowOf(otherWorkspace))?.accepted_at).toBeNull();

    expect(await remove(fx, fx.invitee)).toEqual(DONE);
    await expectNotPending(fx, fx.invitee, second);
  });

  const hourAgo = (minutes = 60) => new Date(Date.now() - minutes * 60_000);

  /** A member whose address has two invite rows, only the later one marked accepted. Returns the older one. */
  async function joinedBefore(fx: Fixture, role: Role, leftover: Role, by: Person) {
    const pending = await invite(fx.ws, fx.invitee.email, by, { role: leftover, created: hourAgo(50) });
    await invite(fx.ws, fx.invitee.email, fx.owner, { created: hourAgo(40), accepted: hourAgo(30) });
    await sql`insert into workspace_members (workspace_id, user_id, role) values (${fx.ws}, ${fx.invitee.id}, ${role})`;
    return pending;
  }

  it("an older invite stops being pending once a later one for the address was accepted", async () => {
    const fx = await fixture();
    const pending = await joinedBefore(fx, "member", "member", fx.owner);
    expect(await previewInvite(getDb(), pending.token)).toBeNull();
    expect(await listedOne(fx, pending)).toBeUndefined();
    expect(await accept(fx.invitee, pending)).toEqual(UNAVAILABLE);
    expect(await remove(fx, fx.invitee)).toEqual(DONE);
    await expectNotPending(fx, fx.invitee, pending);
  });

  it("an older invite is not pending for someone who is no longer a member", async () => {
    const fx = await fixture();
    const pending = await joinedBefore(fx, "member", "admin", fx.owner);
    await sql`delete from workspace_members where workspace_id = ${fx.ws} and user_id = ${fx.invitee.id}`;
    await expectNotPending(fx, fx.invitee, pending);
  });

  it("an older invite is not pending for an admin who left", async () => {
    const fx = await fixture();
    const pending = await joinedBefore(fx, "admin", "admin", fx.owner);
    expect(await removeMember(getDb(), ctx(fx.ws, fx.invitee, "admin"), fx.invitee.id)).toEqual(DONE);
    await expectNotPending(fx, fx.invitee, pending);
  });

  it.each(["removed", "leaving"] as const)("an invite created while its address was joining ends when they are %s", async (how) => {
    const fx = await fixture();
    const elsewhere = await fixture();
    // The accepted invite is older than the pending one, so only the removal can end it.
    await invite(fx.ws, fx.invitee.email, fx.owner, { created: hourAgo(30), accepted: hourAgo(20) });
    await sql`insert into workspace_members (workspace_id, user_id, role) values (${fx.ws}, ${fx.invitee.id}, 'admin')`;
    const late = await invite(fx.ws, fx.invitee.email, fx.owner, { created: hourAgo(10) });
    const expired = await invite(fx.ws, fx.invitee.email, fx.owner, { expires: hourAgo(1) });
    const otherAddress = await invite(fx.ws, `other-${fx.invitee.email}`, fx.owner);
    const otherWorkspace = await invite(elsewhere.ws, fx.invitee.email, elsewhere.owner);

    const gone = how === "removed" ? await remove(fx, fx.invitee) : await removeMember(getDb(), ctx(fx.ws, fx.invitee, "admin"), fx.invitee.id);
    expect(gone).toEqual(DONE);
    expect(await rowOf(late)).toBeUndefined();
    expect(await rowOf(expired)).toBeUndefined();
    expect(await rowOf(otherAddress)).toBeDefined();
    expect(await rowOf(otherWorkspace)).toBeDefined();
    await expectNotPending(fx, fx.invitee, late);
  });

  it("a removal matches the address whatever its letter case", async () => {
    const fx = await fixture();
    await sql`insert into workspace_members (workspace_id, user_id, role) values (${fx.ws}, ${fx.invitee.id}, 'member')`;
    await sql`update "user" set email = ${fx.invitee.email.toUpperCase()} where id = ${fx.invitee.id}`;
    const pending = await invite(fx.ws, fx.invitee.email, fx.owner);
    expect(await remove(fx, fx.invitee)).toEqual(DONE);
    expect(await rowOf(pending)).toBeUndefined();
  });

  it("a refused removal revokes nothing", async () => {
    const fx = await fixture();
    const pending = await invite(fx.ws, fx.owner.email, fx.owner);
    expect(await removeMember(getDb(), ctx(fx.ws, fx.admin, "admin"), fx.owner.id)).toMatchObject({ ok: false, code: "owner_protected" });
    expect(await rowOf(pending)).toBeDefined();
  });

  it("someone removed and invited again can join", async () => {
    const fx = await fixture();
    expect(await accept(fx.invitee, await invite(fx.ws, fx.invitee.email, fx.owner))).toMatchObject({ ok: true });
    expect(await remove(fx, fx.invitee)).toEqual(DONE);
    const again = await createInvite(getDb(), ownerCtx(fx), fx.invitee.email.toUpperCase(), "admin");
    if (!again.ok) throw new Error(again.error);
    expect((await listed(fx)).map((i) => [i.email, i.valid])).toEqual([[fx.invitee.email, true]]);
    expect(await acceptInvite(getDb(), fx.invitee, again.value.token)).toMatchObject({ ok: true });
    expect(await roleOf(fx.ws, fx.invitee)).toBe("admin");
  });

  it("of two invites created at the same time, both work and accepting one ends the other", async () => {
    const fx = await fixture();
    const created = hourAgo(10);
    const one = await invite(fx.ws, fx.invitee.email, fx.owner, { created });
    const two = await invite(fx.ws, fx.invitee.email, fx.owner, { created });
    for (const inv of [one, two]) expect(await previewInvite(getDb(), inv.token)).not.toBeNull();
    // Only one row is marked accepted.
    await sql`update workspace_invites set accepted_at = now() where id = ${one.id}`;
    await expectNotPending(fx, fx.invitee, two);
  });
});

// CLK-417: a revoke takes an unaccepted row only, and tells the admin when the person got there first.
describe("a revoke and an accept", () => {
  const joined = (email: string) => ({
    ok: false,
    joined: true,
    error: `${email} has already joined this workspace, so there is no invite to revoke. To take away their access, remove them under Members.`,
  });
  const revoke = (fx: Fixture, inv: Invite, by = ownerCtx(fx)) => revokeInvite(getDb(), by, inv.id);

  async function pendingOne() {
    const fx = await fixture();
    return { fx, inv: await invite(fx.ws, fx.invitee.email, fx.owner) };
  }

  it("says the person has joined when the accept was there first", async () => {
    const { fx, inv } = await pendingOne();
    let revoking: ReturnType<typeof revoke> | undefined;
    const answer = await whileHeld(sql, holdInvite(inv), () => accept(fx.invitee, inv), async (acceptPid) => {
      revoking = revoke(fx, inv);
      revoking.catch(() => {}); // awaited below
      await untilBlockedBy(sql, acceptPid, 1);
    });
    expect(answer).toMatchObject({ ok: true });
    expect(await revoking).toEqual(joined(inv.email));
    expect(await roleOf(fx.ws, fx.invitee)).toBe("member");
    expect(await rowOf(inv)).toMatchObject({ accepted_at: expect.any(Date) });
  });

  it("stops the accept when the revoke was there first", async () => {
    const { fx, inv } = await pendingOne();
    let accepting: ReturnType<typeof accept> | undefined;
    const answer = await whileHeld(sql, holdInvite(inv), () => revoke(fx, inv), async (revokePid) => {
      accepting = accept(fx.invitee, inv);
      accepting.catch(() => {}); // awaited below
      await untilBlockedBy(sql, revokePid, 1);
    });
    expect(answer).toEqual(DONE);
    expect(await accepting).toEqual(UNAVAILABLE);
    expect(await roleOf(fx.ws, fx.invitee)).toBeUndefined();
  });

  it("says the person has joined after the accept is over, each time, and changes nothing", async () => {
    const { fx, inv } = await pendingOne();
    expect(await accept(fx.invitee, inv)).toMatchObject({ ok: true });
    const rows = async () => [await rowOf(inv), ...(await sql`select * from workspace_members where workspace_id = ${fx.ws} and user_id = ${fx.invitee.id}`)];
    const before = await rows();
    expect(before).toHaveLength(2);
    expect(await revoke(fx, inv)).toEqual(joined(inv.email));
    expect(await revoke(fx, inv, ctx(fx.ws, fx.admin, "admin"))).toEqual(joined(inv.email));
    expect(await rows()).toEqual(before);
  });

  it("stays quiet about an invite that is already revoked, and removes an expired one", async () => {
    const { fx, inv } = await pendingOne();
    expect(await revoke(fx, inv)).toEqual(DONE);
    expect(await revoke(fx, inv)).toEqual(DONE);
    const expired = await invite(fx.ws, fx.invitee.email, fx.owner, { expires: new Date("2026-01-01T00:00:00Z") });
    expect(await revoke(fx, expired)).toEqual(DONE);
    expect(await rowOf(expired)).toBeUndefined();
  });

  it("says nothing about another workspace's accepted invite", async () => {
    const { fx, inv } = await pendingOne();
    const elsewhere = await fixture();
    expect(await accept(fx.invitee, inv)).toMatchObject({ ok: true });
    const before = await rowOf(inv);
    expect(await revoke(elsewhere, inv)).toEqual(DONE);
    expect(await rowOf(inv)).toEqual(before);
  });
});

// Lock order when removing: the membership rows, then the address's invites in id order. The membership is deleted last.
describe("a removal's locks", () => {
  async function memberWithTwoInvites() {
    const fx = await fixture();
    await sql`insert into workspace_members (workspace_id, user_id, role) values (${fx.ws}, ${fx.invitee.id}, 'member')`;
    return { fx, ...(await twoInvites(fx)) };
  }

  it("takes the lower invite first", async () => {
    const { fx, upper, lower } = await memberWithTwoInvites();
    const answer = await whileHeld(sql, holdInvite(lower), () => remove(fx, fx.invitee), async () => {
      await expect(tryLock(upper)).resolves.toHaveLength(1);
    });
    expect(answer).toEqual(DONE);
  });

  it("holds the lower invite while it waits for the higher one", async () => {
    const { fx, upper, lower } = await memberWithTwoInvites();
    const answer = await whileHeld(sql, holdInvite(upper), () => remove(fx, fx.invitee), async () => {
      await expect(tryLock(lower)).rejects.toMatchObject({ code: "55P03" });
    });
    expect(answer).toEqual(DONE);
  });

  it("leaves the membership writable while it waits for an invite, as an accept holding one needs", async () => {
    const { fx, lower } = await memberWithTwoInvites();
    const answer = await whileHeld(sql, holdInvite(lower), () => remove(fx, fx.invitee), async (_, holder) => {
      await holder`insert into workspace_members (workspace_id, user_id, role) values (${fx.ws}, ${fx.invitee.id}, 'member') on conflict do nothing`;
    });
    expect(answer).toEqual(DONE);
    expect(await roleOf(fx.ws, fx.invitee)).toBeUndefined();
  });

  it("refuses an accept that waited for the removal", async () => {
    const { fx, upper, lower } = await memberWithTwoInvites();
    let accepting: ReturnType<typeof accept> | undefined;
    const answer = await whileHeld(sql, holdInvite(lower), () => remove(fx, fx.invitee), async (removalPid) => {
      accepting = accept(fx.invitee, upper);
      accepting.catch(() => {}); // awaited below
      await untilBlockedBy(sql, removalPid, 1);
    });
    expect(answer).toEqual(DONE);
    expect(await accepting).toEqual(UNAVAILABLE);
    expect(await roleOf(fx.ws, fx.invitee)).toBeUndefined();
  });
});

describe("keep invite", () => {
  /** An invite that stopped working because its sender was demoted. */
  async function notValid() {
    const fx = await fixture();
    const inv = await invite(fx.ws, fx.invitee.email, fx.admin, { role: "admin" });
    expect(await demote(fx)).toEqual(DONE);
    return { fx, inv };
  }

  it("by another owner or admin makes the same link work again, changing only the sender", async () => {
    const { fx, inv } = await notValid();
    const keeper = await makePerson(fx.ws, "admin", "Kim Keeper");
    const before = await rowOf(inv);
    expect(await keepInvite(getDb(), ctx(fx.ws, keeper, "admin"), inv.id)).toEqual(DONE);
    expect({ ...(await rowOf(inv)) }).toEqual({ ...before, invited_by: keeper.id });
    expect(await listedOne(fx, inv)).toMatchObject({ valid: true, token: inv.token, senderName: "Kim Keeper" });
    expect(await accept(fx.invitee, inv)).toMatchObject({ ok: true });
    expect(await roleOf(fx.ws, fx.invitee)).toBe("admin");
  });

  it("is refused to a member, a demoted admin, and an admin of another workspace", async () => {
    const { fx, inv } = await notValid();
    const elsewhere = await fixture();
    const member = await makePerson(fx.ws, "member");
    const before = await rowOf(inv);
    const callers = [
      ctx(fx.ws, member, "member"),
      // Their request started while they were still an admin.
      ctx(fx.ws, fx.admin, "admin"),
      ctx(elsewhere.ws, elsewhere.admin, "admin"),
      ctx(fx.ws, elsewhere.admin, "admin"),
    ];
    for (const caller of callers) expect(await keepInvite(getDb(), caller, inv.id)).toEqual(NOT_FOUND);
    expect(await rowOf(inv)).toEqual(before);
  });

  it("waits for the caller's demotion that is not committed yet, then refuses", async () => {
    const { fx, inv } = await notValid();
    const keeper = await makePerson(fx.ws, "admin");
    const before = await rowOf(inv);
    const answer = await whileHeld(
      sql,
      (tx) => tx`update workspace_members set role = 'member' where workspace_id = ${fx.ws} and user_id = ${keeper.id}`,
      () => keepInvite(getDb(), ctx(fx.ws, keeper, "admin"), inv.id),
    );
    expect(answer).toEqual(NOT_FOUND);
    expect(await rowOf(inv)).toEqual(before);
  });

  const past = new Date("2026-01-01T00:00:00Z");
  const DEAD: { state: string; make: (fx: Fixture) => Promise<Invite> }[] = [
    { state: "used", make: (fx) => invite(fx.ws, fx.invitee.email, fx.owner, { accepted: new Date() }) },
    {
      state: "spent by joining with another",
      make: async (fx) => {
        const spent = await invite(fx.ws, fx.invitee.email, fx.owner);
        expect(await accept(fx.invitee, await invite(fx.ws, fx.invitee.email, fx.owner))).toMatchObject({ ok: true });
        return spent;
      },
    },
    {
      state: "overtaken",
      make: async (fx) => {
        const older = await invite(fx.ws, fx.invitee.email, fx.owner, { created: past });
        await invite(fx.ws, fx.invitee.email, fx.owner, { accepted: new Date() });
        return older;
      },
    },
    { state: "expired", make: (fx) => invite(fx.ws, fx.invitee.email, fx.owner, { expires: past }) },
    {
      state: "revoked",
      make: async (fx) => {
        const revoked = await invite(fx.ws, fx.invitee.email, fx.owner);
        await sql`delete from workspace_invites where id = ${revoked.id}`;
        return revoked;
      },
    },
  ];

  it.each(DEAD)("can't revive an invite that is $state", async ({ make }) => {
    const fx = await fixture();
    const inv = await make(fx);
    const before = await rowOf(inv);
    expect(await keepInvite(getDb(), ctx(fx.ws, fx.admin, "admin"), inv.id)).toEqual(NOT_FOUND);
    expect(await rowOf(inv)).toEqual(before);
  });

  it("answers the same for another workspace's invite and for text that is no id", async () => {
    const { inv } = await notValid();
    const elsewhere = await fixture();
    const before = await rowOf(inv);
    expect(await keepInvite(getDb(), ownerCtx(elsewhere), inv.id)).toEqual(NOT_FOUND);
    expect(await keepInvite(getDb(), ownerCtx(elsewhere), "not-a-uuid")).toEqual(NOT_FOUND);
    expect(await rowOf(inv)).toEqual(before);
  });
});
