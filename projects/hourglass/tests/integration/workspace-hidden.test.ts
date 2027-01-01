// CLK-444: a workspace with a purge date is gone for everyone at once, also while the date is still ahead. One case per
// reader that turns a membership or an invite into access; each fails when its `liveWorkspace()` is taken out.
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import { acceptInviteForSession, getMyWorkspaces, switchActiveWorkspace } from "@/server/account";
import { findMyTimer } from "@/server/my-timer";
import type { Session } from "@/server/context";
import { previewInvite } from "@/server/members";
import { createWorkspace, resolveMembership } from "@/server/workspaces";

// Switching and joining also write the cookie that remembers the workspace (CLK-400). Only the session counts here.
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined, set: () => {} }) }));

const sql = postgres(inject("databaseUrl"), { max: 2, onnotice: () => {} });
const db = drizzle(sql, { schema });
const { session, timeEntries, user, workspaceInvites, workspaceMembers, workspaces } = schema;

beforeAll(() => {
  process.env.DATABASE_URL = inject("databaseUrl");
});
afterAll(async () => {
  await sql.end();
});

const DAY = 24 * 60 * 60 * 1000;
const hide = (id: string) => db.update(workspaces).set({ purgeAt: new Date(Date.now() + 14 * DAY) }).where(eq(workspaces.id, id));
const restore = (id: string) => db.update(workspaces).set({ purgeAt: null }).where(eq(workspaces.id, id));

/** Signed in, with the session acting in `active`. */
async function person(name: string) {
  const id = crypto.randomUUID();
  const email = `hidden-${id}@example.test`;
  await db.insert(user).values({ id, name, email });
  return { id, email };
}
async function signedIn(p: { id: string; email: string }, active: string | null): Promise<Session> {
  const sessionId = crypto.randomUUID();
  await db.insert(session).values({ id: sessionId, token: sessionId, userId: p.id, activeWorkspaceId: active, expiresAt: new Date(Date.now() + DAY), updatedAt: new Date() });
  return { user: { id: p.id, name: "u", email: p.email, timezone: "UTC", prefs: DEFAULT_PREFERENCES }, sessionId, activeWorkspaceId: active };
}
const activeOf = async (s: Session) => (await db.select().from(session).where(eq(session.id, s.sessionId)))[0]!.activeWorkspaceId;

/** Two workspaces of one owner: Gone is the older one, so it is also what a session without a workspace falls back to. */
let owner: { id: string; email: string };
let gone: string;
let kept: string;
beforeEach(async () => {
  owner = await person("Owner");
  gone = await createWorkspace(db, owner.id, "Gone Co");
  kept = await createWorkspace(db, owner.id, "Kept Co");
});

async function invite(workspaceId: string, email: string) {
  const token = crypto.randomUUID();
  await db.insert(workspaceInvites).values({ workspaceId, email, role: "member", token, invitedBy: owner.id, expiresAt: new Date(Date.now() + DAY) });
  return token;
}

describe("a workspace with a purge date is hidden", () => {
  it("from the switcher, and it is back when the date is taken away", async () => {
    const s = await signedIn(owner, kept);
    expect((await getMyWorkspaces(s)).map((w) => w.id)).toEqual([gone, kept]);
    await hide(gone);
    expect(await getMyWorkspaces(s)).toEqual([{ id: kept, name: "Kept Co" }]);
    await restore(gone);
    expect((await getMyWorkspaces(s)).map((w) => w.id)).toEqual([gone, kept]);
  });

  it("as the active workspace of a session that is in it", async () => {
    expect((await resolveMembership(db, owner.id, gone))?.workspace.id).toBe(gone);
    await hide(gone);
    expect((await resolveMembership(db, owner.id, gone))?.workspace.id).toBe(kept);
    expect((await resolveMembership(db, owner.id, null))?.workspace.id).toBe(kept);
    await hide(kept);
    expect(await resolveMembership(db, owner.id, gone)).toBeNull();
  });

  it("from a switch to it", async () => {
    const s = await signedIn(owner, kept);
    await hide(gone);
    expect(await switchActiveWorkspace(s, gone)).toBe(false);
    expect(await activeOf(s)).toBe(kept);
  });

  it("from the timer question: no name, and not here", async () => {
    const [timer] = await db.insert(timeEntries).values({ workspaceId: gone, userId: owner.id, startedAt: new Date("2026-12-01T09:00:00Z") }).returning();
    expect(await findMyTimer(await signedIn(owner, gone))).toEqual({ id: timer!.id, workspaceName: "Gone Co", here: true });
    await hide(gone);
    expect(await findMyTimer(await signedIn(owner, gone))).toEqual({ id: timer!.id, workspaceName: null, here: false });
  });

  it("from its invite's page", async () => {
    const token = await invite(gone, "guest@example.test");
    expect((await previewInvite(db, token))?.workspaceName).toBe("Gone Co");
    await hide(gone);
    expect(await previewInvite(db, token)).toBeNull();
  });

  it("from the person who accepts its invite, who gets the answer of an unknown link", async () => {
    const guest = await person("Guest");
    const token = await invite(gone, guest.email);
    const s = await signedIn(guest, null);
    await hide(gone);
    const unknown = await acceptInviteForSession(s, "no-such-token");
    expect(unknown.ok).toBe(false);
    expect(await acceptInviteForSession(s, token)).toEqual(unknown);
    expect(await db.select().from(workspaceMembers).where(eq(workspaceMembers.userId, guest.id))).toEqual([]);
    expect((await db.select().from(workspaceInvites).where(eq(workspaceInvites.token, token)))[0]!.acceptedAt).toBeNull();
    await restore(gone);
    expect(await acceptInviteForSession(s, token)).toEqual({ ok: true, value: { workspaceId: gone } });
  });
});
