import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, afterEach, beforeEach, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { MEMBER_CHANGE_MESSAGES, type MemberChangeError } from "@/server/roles";
import { acceptInvite, createInvite, listInvites, revokeInvite } from "@/server/invites";
import { changeRole, listMembers, removeMember, renameWorkspace, type TeamContext } from "@/server/members";
import { createWorkspace, resolveMembership } from "@/server/workspaces";

const sql = postgres(inject("databaseUrl"), { max: 2, onnotice: () => {} });
const db = drizzle(sql, { schema });

beforeEach(() => {
  vi.stubEnv("APP_ENV", "testing");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

afterAll(async () => {
  await sql.end();
});

async function makeUser(label: string) {
  const id = crypto.randomUUID();
  const email = `${label}-${id.slice(0, 8)}@example.test`;
  await db.insert(schema.user).values({ id, name: label, email });
  return { id, email };
}

/** Builds the context exactly as getContext() does: from the user id and the session's active workspace. */
async function contextFor(userId: string, activeWorkspaceId: string | null): Promise<TeamContext> {
  const m = await resolveMembership(db, userId, activeWorkspaceId);
  if (!m) throw new Error("no membership");
  return { user: { id: userId }, workspace: m.workspace, role: m.role };
}

async function roleOf(workspaceId: string, userId: string) {
  const [row] = await db
    .select({ role: schema.workspaceMembers.role })
    .from(schema.workspaceMembers)
    .where(and(eq(schema.workspaceMembers.workspaceId, workspaceId), eq(schema.workspaceMembers.userId, userId)));
  return row?.role ?? null;
}

describe("workspace isolation (IDOR)", () => {
  it("a user can't read, change or remove another workspace's members", async () => {
    const alice = await makeUser("alice");
    const bob = await makeUser("bob");
    const bobsTeammate = await makeUser("carol");
    const aliceWs = await createWorkspace(db, alice.id, "Alice Co");
    const bobWs = await createWorkspace(db, bob.id, "Bob Co");
    await db.insert(schema.workspaceMembers).values({ workspaceId: bobWs, userId: bobsTeammate.id, role: "member" });

    // Even with Bob's workspace id planted as her active workspace, Alice's context stays in her own workspace.
    const aliceCtx = await contextFor(alice.id, bobWs);
    expect(aliceCtx.workspace.id).toBe(aliceWs);

    const visible = await listMembers(db, aliceCtx);
    expect(visible.map((m) => m.email)).toEqual([alice.email]);

    expect(await changeRole(db, aliceCtx, bobsTeammate.id, "admin")).toEqual({ ok: false, code: "not_found", error: "Member not found." });
    expect(await removeMember(db, aliceCtx, bobsTeammate.id)).toEqual({ ok: false, code: "not_found", error: "Member not found." });
    expect(await roleOf(bobWs, bobsTeammate.id)).toBe("member");

    await renameWorkspace(db, aliceCtx, "Renamed");
    const [bobRow] = await db.select().from(schema.workspaces).where(eq(schema.workspaces.id, bobWs));
    expect(bobRow?.name).toBe("Bob Co");
  });
});

describe("team management", () => {
  it("owner invites, the invitee accepts, roles change, and members can't manage", async () => {
    const owner = await makeUser("owner");
    const dana = await makeUser("dana");
    const ws = await createWorkspace(db, owner.id, "Team Co");
    const ownerCtx = await contextFor(owner.id, ws);

    const invite = await createInvite(db, ownerCtx, dana.email.toUpperCase(), "member");
    if (!invite.ok) throw new Error(invite.error);
    expect((await listInvites(db, ownerCtx)).map((i) => i.email)).toEqual([dana.email]);

    // A different signed-in user can't use Dana's link.
    const eve = await makeUser("eve");
    expect((await acceptInvite(db, eve, invite.value.token)).ok).toBe(false);

    expect(await acceptInvite(db, dana, invite.value.token)).toEqual({ ok: true, value: { workspaceId: ws } });
    expect(await roleOf(ws, dana.id)).toBe("member");
    expect((await acceptInvite(db, dana, invite.value.token)).ok).toBe(false); // single use

    // Members can't reach team actions, even against themselves or the owner.
    const danaCtx = await contextFor(dana.id, ws);
    expect(danaCtx.role).toBe("member");
    expect((await createInvite(db, danaCtx, "x@example.test", "member")).ok).toBe(false);
    expect((await changeRole(db, danaCtx, owner.id, "member")).ok).toBe(false);
    expect((await removeMember(db, danaCtx, owner.id)).ok).toBe(false);
    expect(await listInvites(db, danaCtx)).toEqual([]);

    // The owner promotes Dana; Dana as admin still can't remove the owner.
    expect(await changeRole(db, ownerCtx, dana.id, "admin")).toEqual({ ok: true, value: undefined });
    const danaAdmin = await contextFor(dana.id, ws);
    expect(danaAdmin.role).toBe("admin");
    expect((await removeMember(db, danaAdmin, owner.id)).ok).toBe(false);
    expect((await changeRole(db, ownerCtx, dana.id, "owner")).ok).toBe(false);

    expect(await removeMember(db, ownerCtx, dana.id)).toEqual({ ok: true, value: undefined });
    expect(await roleOf(ws, dana.id)).toBeNull();
  });
});

describe("invite edge cases", () => {
  it("an expired invite can't be accepted, and a malformed revoke id is a clean failure", async () => {
    const owner = await makeUser("owner2");
    const late = await makeUser("late");
    const ws = await createWorkspace(db, owner.id, "Expiry Co");
    const ownerCtx = await contextFor(owner.id, ws);
    const invite = await createInvite(db, ownerCtx, late.email, "member");
    if (!invite.ok) throw new Error(invite.error);
    await db
      .update(schema.workspaceInvites)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(schema.workspaceInvites.token, invite.value.token));

    expect(await acceptInvite(db, late, invite.value.token)).toEqual({ ok: false, error: "This invite link is invalid or has expired. Ask your workspace admin for a new one." });
    expect(await roleOf(ws, late.id)).toBeNull();
    expect(await listInvites(db, ownerCtx)).toEqual([]);
    expect(await revokeInvite(db, ownerCtx, "not-a-uuid")).toEqual({ ok: false, error: "Invite not found." });
  });
});

type Who = "owner" | "admin" | "member";
type Target = "owner" | "other admin" | "member" | "self";
type Outcome = "ok" | Exclude<MemberChangeError, "not_found">;

async function roleFixture() {
  const owner = await makeUser("o");
  const admin1 = await makeUser("a1");
  const admin2 = await makeUser("a2");
  const member1 = await makeUser("m1");
  const member2 = await makeUser("m2");
  const ws = await createWorkspace(db, owner.id, "Roles Co");
  await db.insert(schema.workspaceMembers).values([
    { workspaceId: ws, userId: admin1.id, role: "admin" },
    { workspaceId: ws, userId: admin2.id, role: "admin" },
    { workspaceId: ws, userId: member1.id, role: "member" },
    { workspaceId: ws, userId: member2.id, role: "member" },
  ]);
  const actors = { owner, admin: admin1, member: member1 } satisfies Record<Who, { id: string }>;
  const targets = (actor: Who) =>
    ({
      owner: owner.id,
      "other admin": actor === "admin" ? admin2.id : admin1.id,
      member: actor === "member" ? member2.id : member1.id,
      self: actors[actor].id,
    }) satisfies Record<Target, string>;
  return { ws, actors, targets, admin2, member2, member1, admin1, owner };
}

const MATRIX: [Who, Target, Outcome, Outcome][] = [
  ["owner", "self", "owner_protected", "owner_protected"],
  ["owner", "other admin", "ok", "ok"],
  ["owner", "member", "ok", "ok"],
  ["admin", "owner", "owner_protected", "owner_protected"],
  ["admin", "other admin", "admin_peer", "admin_peer"],
  ["admin", "member", "ok", "ok"],
  ["admin", "self", "ok", "ok"],
  ["member", "owner", "forbidden", "forbidden"],
  ["member", "other admin", "forbidden", "forbidden"],
  ["member", "member", "forbidden", "forbidden"],
  ["member", "self", "forbidden", "forbidden"],
];

describe("role rules (CLK-190)", () => {
  it.each(MATRIX)("%s acting on %s: role change %s, removal %s", async (who, target, roleOutcome, removeOutcome) => {
    for (const op of ["role", "remove"] as const) {
      const fx = await roleFixture();
      const ctx = await contextFor(fx.actors[who].id, fx.ws);
      const targetId = fx.targets(who)[target];
      const before = await roleOf(fx.ws, targetId);
      const expected = op === "role" ? roleOutcome : removeOutcome;
      const res = op === "role" ? await changeRole(db, ctx, targetId, before === "admin" ? "member" : "admin") : await removeMember(db, ctx, targetId);
      if (expected === "ok") {
        expect(res).toEqual({ ok: true, value: undefined });
        expect(await roleOf(fx.ws, targetId)).toBe(op === "role" ? (before === "admin" ? "member" : "admin") : null);
      } else {
        expect(res).toEqual({ ok: false, code: expected, error: MEMBER_CHANGE_MESSAGES[expected] });
        expect(await roleOf(fx.ws, targetId)).toBe(before);
      }
    }
  });

  it("refuses to grant ownership or an unknown role, and treats an unchanged role as a no-op", async () => {
    const fx = await roleFixture();
    const ownerCtx = await contextFor(fx.owner.id, fx.ws);
    expect(await changeRole(db, ownerCtx, fx.member1.id, "owner")).toMatchObject({ ok: false, code: "invalid_role" });
    expect(await changeRole(db, ownerCtx, fx.member1.id, "root")).toMatchObject({ ok: false, code: "invalid_role" });
    expect(await changeRole(db, ownerCtx, fx.member1.id, "member")).toEqual({ ok: true, value: undefined });
    expect(await roleOf(fx.ws, fx.member1.id)).toBe("member");
    expect(await changeRole(db, ownerCtx, "", "admin")).toMatchObject({ ok: false, code: "not_found" });
  });

  it("an admin who steps down loses the controls at once, and the owner is untouched when an admin leaves", async () => {
    const fx = await roleFixture();
    const adminCtx = await contextFor(fx.admin1.id, fx.ws);
    expect(await changeRole(db, adminCtx, fx.admin1.id, "member")).toEqual({ ok: true, value: undefined });
    expect(await removeMember(db, adminCtx, fx.member2.id)).toMatchObject({ ok: false, code: "forbidden" });
    const other = await contextFor(fx.admin2.id, fx.ws);
    expect(await removeMember(db, other, fx.admin2.id)).toEqual({ ok: true, value: undefined });
    expect(await roleOf(fx.ws, fx.owner.id)).toBe("owner");
  });
});

describe("role rules under concurrency (CLK-190)", () => {
  const holder = postgres(inject("databaseUrl"), { max: 1, onnotice: () => {} });
  afterAll(async () => {
    await holder.end();
  });

  async function waitForLockWait() {
    for (let i = 0; i < 100; i++) {
      const [row] = await sql<{ n: number }[]>`select count(*)::int as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock' and query like '%"workspace_members"%'`;
      if (row && row.n > 0) return;
      await new Promise((r) => setTimeout(r, 50));
    }
    throw new Error("the change never waited on a row lock");
  }

  /**
   * Runs `write` in a held transaction, starts `attempt`, waits until it blocks on a lock, runs `whileBlocked`, then
   * commits `write`. The held transaction is released even when a step throws, so one failure can't stall the next test.
   */
  async function racing<T>(
    write: (tx: postgres.TransactionSql) => Promise<unknown>,
    attempt: () => Promise<T>,
    whileBlocked?: () => Promise<void>,
  ): Promise<T> {
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let started!: () => void;
    const hasWritten = new Promise<void>((r) => (started = r));
    const writer = holder.begin(async (tx) => {
      await write(tx);
      started();
      await released;
    });
    let pending: Promise<T> | undefined;
    try {
      await hasWritten;
      pending = attempt();
      pending.catch(() => {});
      await waitForLockWait();
      await whileBlocked?.();
    } finally {
      release();
      await writer;
    }
    return pending;
  }

  it("an admin removing a member the owner is promoting at that moment is refused", async () => {
    const fx = await roleFixture();
    const adminCtx = await contextFor(fx.admin1.id, fx.ws);
    const res = await racing(
      (tx) => tx`update workspace_members set role = 'admin' where workspace_id = ${fx.ws} and user_id = ${fx.member1.id}`,
      () => removeMember(db, adminCtx, fx.member1.id),
    );
    expect(res).toMatchObject({ ok: false, code: "admin_peer" });
    expect(await roleOf(fx.ws, fx.member1.id)).toBe("admin");
  });

  it("an admin demoted mid-request loses the right to change members", async () => {
    const fx = await roleFixture();
    const adminCtx = await contextFor(fx.admin1.id, fx.ws);
    expect(adminCtx.role).toBe("admin");
    const res = await racing(
      (tx) => tx`update workspace_members set role = 'member' where workspace_id = ${fx.ws} and user_id = ${fx.admin1.id}`,
      () => removeMember(db, adminCtx, fx.member2.id),
    );
    expect(res).toMatchObject({ ok: false, code: "forbidden" });
    expect(await roleOf(fx.ws, fx.member2.id)).toBe("member");
  });

  it("locks the pair in user_id order, so crossing changes queue instead of deadlocking", async () => {
    const owner = await makeUser("o3");
    const tag = crypto.randomUUID().slice(0, 8);
    const low = { id: `a-${tag}`, email: `low-${tag}@example.test` };
    const high = { id: `b-${tag}`, email: `high-${tag}@example.test` };
    await db.insert(schema.user).values([
      { id: high.id, name: "high", email: high.email },
      { id: low.id, name: "low", email: low.email },
    ]);
    const ws = await createWorkspace(db, owner.id, "Order Co");
    // The higher id goes in first, so heap order is the opposite of user_id order.
    await db.insert(schema.workspaceMembers).values({ workspaceId: ws, userId: high.id, role: "admin" });
    await db.insert(schema.workspaceMembers).values({ workspaceId: ws, userId: low.id, role: "member" });
    const adminCtx = await contextFor(high.id, ws);
    // Without an index the planner scans in heap order, so only an explicit ORDER BY yields user_id order.
    const seqSql = postgres(inject("databaseUrl"), { max: 1, onnotice: () => {}, connection: { enable_indexscan: "off", enable_bitmapscan: "off", enable_indexonlyscan: "off" } });
    const seqDb = drizzle(seqSql, { schema });

    const probe = async () => {
      await expect(sql`select 1 from workspace_members where workspace_id = ${ws} and user_id = ${low.id} for update nowait`).rejects.toMatchObject({ code: "55P03" });
    };
    const res = await racing(
      (tx) => tx`select 1 from workspace_members where workspace_id = ${ws} and user_id = ${high.id} for update`,
      () => removeMember(seqDb, adminCtx, low.id),
      probe,
    ).finally(() => seqSql.end());
    expect(res).toEqual({ ok: true, value: undefined });
  });
});
