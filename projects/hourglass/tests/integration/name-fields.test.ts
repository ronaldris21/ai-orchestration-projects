// CLK-49: a tab pasted into a person's or workspace name is a space, and only other control characters are refused.
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import * as schema from "@/db/schema";
import { DEFAULT_PREFERENCES } from "@/lib/format/preferences";
import type { Context } from "@/server/context";
import { inviteToWorkspace } from "@/server/team";
import { createWorkspace } from "@/server/workspaces";

const current = vi.hoisted(() => ({ ctx: null as Context | null }));
vi.mock("@/server/context", () => ({
  getContext: async () => current.ctx,
  getSession: async () => ({ user: current.ctx!.user, sessionId: current.ctx!.sessionId, activeWorkspaceId: current.ctx!.workspace.id }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {}, delete: () => {}, has: () => false }),
}));

const sql = postgres(inject("databaseUrl"), { max: 4, onnotice: () => {} });
const db = drizzle(sql, { schema });

const account = await import("@/app/(app)/actions");
const auth = await import("@/app/(auth)/actions");

const owner = { id: crypto.randomUUID(), name: "Ada\tLovelace", email: `names-${crypto.randomUUID()}@example.test`, timezone: "UTC" };
const CONTROL_ERROR = "Remove the control characters and try again.";
const PASSWORD = "tab\there-password";

beforeAll(async () => {
  process.env.DATABASE_URL = inject("databaseUrl");
  process.env.APP_ENV = "testing";
  process.env.BETTER_AUTH_SECRET ??= "integration-test-secret-at-least-32-chars";
  process.env.BETTER_AUTH_URL ??= "http://localhost:3000";
  await db.insert(schema.user).values(owner);
  const workspaceId = await createWorkspace(db, owner.id, "Names Co");
  current.ctx = { user: { ...owner, prefs: DEFAULT_PREFERENCES }, workspace: { id: workspaceId, name: "Names Co" }, role: "owner", sessionId: "s" };
});
afterAll(async () => {
  await sql.end();
});

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

/** Next's redirect() throws an error whose digest names the target. */
async function redirectTarget(p: Promise<unknown>): Promise<string> {
  const err = await p.then(
    (state) => state,
    (e: unknown) => e,
  );
  const digest = (err as { digest?: unknown } | null)?.digest;
  if (typeof digest !== "string" || !digest.startsWith("NEXT_REDIRECT")) throw new Error(`expected a redirect, got ${JSON.stringify(err)}`);
  return digest.split(";")[2] ?? "";
}

const newEmail = () => `names-${crypto.randomUUID()}@example.test`;
const signUpForm = (fields: Record<string, string>) => form({ name: "Grace", email: newEmail(), password: PASSWORD, workspace: "Lab", ...fields });
const userByEmail = async (email: string) => (await db.select().from(schema.user).where(eq(schema.user.email, email)))[0];
const workspacesOf = async (userId: string) =>
  (
    await db
      .select({ name: schema.workspaces.name })
      .from(schema.workspaces)
      .innerJoin(schema.workspaceMembers, eq(schema.workspaceMembers.workspaceId, schema.workspaces.id))
      .where(eq(schema.workspaceMembers.userId, userId))
  ).map((w) => w.name);

describe("a tab in a name", () => {
  it("lets a user stored with one change their time zone", async () => {
    const profile = { name: owner.name, timezone: "Europe/Paris", week_start: "monday", date_format: "YYYY-MM-DD", time_format: "24h", duration_format: "full" };
    expect(await account.updateProfile(undefined, form(profile))).toEqual({ ok: "Profile saved." });
    const [stored] = await db.select().from(schema.user).where(eq(schema.user.id, owner.id));
    expect(stored).toMatchObject({ name: "Ada Lovelace", timezone: "Europe/Paris" });
  });

  it("renames a workspace", async () => {
    expect(await account.renameWorkspaceAction(undefined, form({ name: "Acme\tStudio 2" }))).toEqual({ ok: "Workspace name saved." });
    const [stored] = await db.select().from(schema.workspaces).where(eq(schema.workspaces.id, current.ctx!.workspace.id));
    expect(stored!.name).toBe("Acme Studio 2");
  });

  it("creates a workspace", async () => {
    expect(await redirectTarget(account.createWorkspaceAction(undefined, form({ name: "Second\t\tStudio" })))).toBe("/tracker");
    expect(await workspacesOf(owner.id)).toContain("Second Studio");
  });

  it("signs up with one in both names", async () => {
    const email = newEmail();
    expect(await redirectTarget(auth.signUp(undefined, signUpForm({ email, name: "Grace\tHopper", workspace: "Navy\tLab" })))).toBe("/tracker");
    const created = await userByEmail(email);
    expect(created!.name).toBe("Grace Hopper");
    expect(await workspacesOf(created!.id)).toEqual(["Navy Lab"]);
  });
});

describe("another control character in a name", () => {
  it.each([
    ["updateProfile", () => account.updateProfile(undefined, form({ name: "a\u0000b", timezone: "UTC" }))],
    ["createWorkspaceAction", () => account.createWorkspaceAction(undefined, form({ name: "a\u0000b" }))],
    ["renameWorkspaceAction", () => account.renameWorkspaceAction(undefined, form({ name: "a\u0000b" }))],
    ["signUp, person", () => auth.signUp(undefined, signUpForm({ name: "a\u0000b" }))],
    ["signUp, workspace", () => auth.signUp(undefined, signUpForm({ workspace: "a\u0000b" }))],
  ])("is refused with its own message by %s", async (_action, run) => {
    expect(await run()).toEqual({ error: CONTROL_ERROR });
  });

  it("is ignored in the unused workspace field of an invite sign-up", async () => {
    const email = newEmail();
    const invite = await inviteToWorkspace(current.ctx!, email, "member");
    if (!invite.ok) throw new Error(invite.error);
    const { token } = invite.value;
    const submitted = signUpForm({ email, invite: token, workspace: "a\u0000b" });
    expect(await redirectTarget(auth.signUp(undefined, submitted))).toBe(`/invite/${token}`);
    expect((await userByEmail(email))!.name).toBe("Grace");
  });
});

describe("fields that keep their tab rules", () => {
  it("logs in with a tab in the password, and refuses one in next", async () => {
    const email = newEmail();
    await redirectTarget(auth.signUp(undefined, signUpForm({ email })));
    expect(await redirectTarget(auth.logIn(undefined, form({ email, password: PASSWORD, next: "/team" })))).toBe("/team");
    expect(await redirectTarget(auth.logIn(undefined, form({ email, password: PASSWORD, next: "/te\tam" })))).toBe("/tracker");
  });
});
