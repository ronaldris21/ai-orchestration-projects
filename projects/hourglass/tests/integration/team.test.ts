import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, afterEach, beforeEach, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { acceptInvite, changeRole, createInvite, listInvites, listMembers, removeMember, renameWorkspace, revokeInvite, type TeamContext } from "@/server/members";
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

    expect(await changeRole(db, aliceCtx, bobsTeammate.id, "admin")).toEqual({ ok: false, error: "Member not found." });
    expect(await removeMember(db, aliceCtx, bobsTeammate.id)).toEqual({ ok: false, error: "Member not found." });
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

    expect(await acceptInvite(db, late, invite.value.token)).toEqual({ ok: false, error: "This invite link is invalid or has expired." });
    expect(await roleOf(ws, late.id)).toBeNull();
    expect(await listInvites(db, ownerCtx)).toEqual([]);
    expect(await revokeInvite(db, ownerCtx, "not-a-uuid")).toEqual({ ok: false, error: "Invite not found." });
  });
});
