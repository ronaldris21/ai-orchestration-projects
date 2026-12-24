import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "@/db/schema";

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {}, getAll: () => [], has: () => false }),
}));

const sql = postgres(inject("databaseUrl"), { max: 2, onnotice: () => {} });
const db = drizzle(sql, { schema });

let signUp: typeof import("@/app/(auth)/actions").signUp;
let checkSignup: typeof import("@/server/rate-limit").checkSignup;

beforeAll(async () => {
  process.env.DATABASE_URL = inject("databaseUrl");
  process.env.APP_ENV = "testing";
  process.env.BETTER_AUTH_SECRET = "signup-invite-limit-secret-0123456789";
  process.env.BETTER_AUTH_URL = "http://localhost:3399";
  ({ signUp } = await import("@/app/(auth)/actions"));
  ({ checkSignup } = await import("@/server/rate-limit"));
});

afterAll(async () => {
  await sql.end();
});

const HOUR = 60 * 60 * 1000;
const TOO_MANY = /^Too many sign-up attempts/;

/** Next's redirect() throws an error whose digest names the target. */
async function redirectTarget(p: Promise<unknown>): Promise<string> {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  const digest = (err as { digest?: unknown } | null)?.digest;
  if (typeof digest !== "string" || !digest.startsWith("NEXT_REDIRECT")) throw new Error(`expected a redirect, got ${String(err)}`);
  return digest.split(";")[2] ?? "";
}

/** A company domain whose per-domain budget is used up by 20 junk sign-ups, plus a workspace that invites people to it. */
async function floodedDomain() {
  const domain = `inv-${process.pid}-${randomBytes(4).toString("hex")}.test`;
  for (let i = 0; i < 20; i++) expect(checkSignup(`junk${i}@${domain}`).ok).toBe(true);
  expect(checkSignup(`junk20@${domain}`).ok).toBe(false);
  const [workspace] = await db.insert(schema.workspaces).values({ name: `Invites ${domain}` }).returning({ id: schema.workspaces.id });
  const owner = ownerOf(workspace!.id);
  await db.insert(schema.user).values({ id: owner, name: "Owner", email: `${owner}@example.test` });
  await db.insert(schema.workspaceMembers).values({ workspaceId: workspace!.id, userId: owner, role: "owner" });
  return { domain, workspaceId: workspace!.id };
}

/** An invite only counts while its sender may invite, so each workspace gets an owner who sends them. */
const ownerOf = (workspaceId: string) => `owner-${workspaceId}`;

async function invite(workspaceId: string, email: string, over: { acceptedAt?: Date; expiresAt?: Date } = {}) {
  const token = randomBytes(24).toString("base64url");
  await db.insert(schema.workspaceInvites).values({ workspaceId, email, token, invitedBy: ownerOf(workspaceId), expiresAt: over.expiresAt ?? new Date(Date.now() + HOUR), acceptedAt: over.acceptedAt });
  return token;
}

function form(email: string, token: string) {
  const f = new FormData();
  f.set("name", "Invitee");
  f.set("email", email);
  f.set("password", "correct horse battery");
  f.set("invite", token);
  return f;
}

describe("signUp with an invite, while strangers use up the company domain's sign-up limit", () => {
  it("lets the invited address sign up and sends it on to accept the invite", async () => {
    const { domain, workspaceId } = await floodedDomain();
    const email = `new@${domain}`;
    const token = await invite(workspaceId, email);
    expect(await redirectTarget(signUp(undefined, form(email, token)))).toBe(`/invite/${token}`);
  });

  it("gives an invite for another address no exemption", async () => {
    const { domain, workspaceId } = await floodedDomain();
    const token = await invite(workspaceId, `invited@${domain}`);
    expect(await signUp(undefined, form(`someone-else@${domain}`, token))).toEqual({ error: expect.stringMatching(TOO_MANY) });
  });

  it("gives no exemption to an invite that was already accepted", async () => {
    const { domain, workspaceId } = await floodedDomain();
    const email = `used@${domain}`;
    const token = await invite(workspaceId, email, { acceptedAt: new Date() });
    expect(await signUp(undefined, form(email, token))).toEqual({ error: expect.stringMatching(TOO_MANY) });
  });

  it("gives no exemption to an invite that has expired", async () => {
    const { domain, workspaceId } = await floodedDomain();
    const email = `late@${domain}`;
    const token = await invite(workspaceId, email, { expiresAt: new Date(Date.now() - HOUR) });
    expect(await signUp(undefined, form(email, token))).toEqual({ error: expect.stringMatching(TOO_MANY) });
  });

  it("gives no exemption to a token nobody issued, or one that is oversized or malformed", async () => {
    const { domain } = await floodedDomain();
    const email = `guess@${domain}`;
    expect(await signUp(undefined, form(email, randomBytes(24).toString("base64url")))).toEqual({ error: expect.stringMatching(TOO_MANY) });
    expect(await signUp(undefined, form(email, "x".repeat(4096)))).toEqual({ error: expect.stringMatching(TOO_MANY) });
    expect(await signUp(undefined, form(email, "a\u0000b"))).toEqual({ error: expect.stringMatching(TOO_MANY) });
  });
});
