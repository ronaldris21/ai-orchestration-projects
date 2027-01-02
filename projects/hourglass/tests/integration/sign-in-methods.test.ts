// A method that is off is refused by the server, whichever way it is asked for (CLK-468). Each refusal is compared with
// every table as it was: no session, no account, no message. On a database of its own, because it reads all of them.
import { createHash, randomUUID } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { SignInConfig } from "@/config/sign-in";
import { METHOD_OFF } from "@/lib/sign-in";
import { type AccountDb, changes, type Device, openAccountDb, PASSWORD, type Person, signIn, signUp, snapshot } from "./helpers/account-db";

const AS_TODAY: SignInConfig = { methods: { password: true, google: false, emailLink: false }, confirmEmail: false };
const NO_PASSWORD: SignInConfig = { methods: { password: false, google: true, emailLink: false }, confirmEmail: false };

const product = vi.hoisted(() => ({ now: undefined as unknown }));
const jar = vi.hoisted(() => ({ set: [] as string[] }));
vi.mock("@/config/sign-in", () => ({
  get SIGN_IN() {
    return product.now;
  },
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, delete: () => {}, set: (name: string) => void jar.set.push(name) }),
}));

const OFF = { body: { code: "SIGN_IN_METHOD_OFF" } };
const RESET_TOKEN = "a-reset-token-that-is-still-good";
/** As src/server/links.ts writes one. */
const LINK_TOKEN = "k".repeat(43);
const NEXT = "a brand new password";

let db: AccountDb;
let ada: Person;
let device: Device;
type Api = Record<string, (input: object) => Promise<unknown>>;

/** The app as another product would start it: fresh modules, which read the choice again. */
async function appWith(config: SignInConfig) {
  product.now = config;
  vi.resetModules();
  const { getAuth } = await import("@/server/auth");
  return { auth: getAuth(), api: getAuth().api as unknown as Api };
}

beforeAll(async () => {
  vi.stubEnv("GOOGLE_CLIENT_ID", "client-id-for-the-test");
  vi.stubEnv("GOOGLE_CLIENT_SECRET", "client-secret-for-the-test");
  vi.stubEnv("EMAIL_TRANSPORT", "");
  product.now = AS_TODAY;
  db = await openAccountDb();
  ada = await signUp(db, "Ada Long");
  device = await signIn(ada);
  // What better-auth's own reset would accept.
  const link = `link:reset-password:${createHash("sha256").update(LINK_TOKEN).digest("hex")}`;
  await db.sql`insert into verification (id, identifier, value, expires_at) values (${randomUUID()}, ${link}, ${ada.id}, now() + interval '1 hour')`;
  await db.sql`insert into verification (id, identifier, value, expires_at) values (${randomUUID()}, ${`reset-password:${RESET_TOKEN}`}, ${ada.id}, now() + interval '1 hour')`;
});

afterAll(async () => {
  vi.unstubAllEnvs();
  await db?.close();
});

beforeEach(() => {
  jar.set.length = 0;
});

async function unchanged<T>(act: () => Promise<T>): Promise<T> {
  const before = await snapshot(db.sql);
  const answer = await act();
  expect(changes(before, await snapshot(db.sql))).toEqual({});
  expect(jar.set).toEqual([]);
  return answer;
}

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

/** Each endpoint of better-auth that reads or writes a password, with input it would accept. */
const passwordCalls: [name: string, input: () => object][] = [
  ["signInEmail", () => ({ body: { email: ada.email, password: PASSWORD } })],
  ["signUpEmail", () => ({ body: { name: "New", email: "new-person@example.test", password: PASSWORD, timezone: "UTC" } })],
  ["verifyPassword", () => ({ body: { password: PASSWORD } })],
  ["checkPassword", () => ({ body: { password: PASSWORD } })],
  ["changePassword", () => ({ body: { currentPassword: PASSWORD, newPassword: NEXT } })],
  ["replacePassword", () => ({ body: { currentPassword: PASSWORD, newPassword: NEXT } })],
  ["setPassword", () => ({ body: { newPassword: NEXT } })],
  ["requestPasswordReset", () => ({ body: { email: ada.email } })],
  ["requestPasswordResetCallback", () => ({ params: { token: RESET_TOKEN }, query: { callbackURL: "/login" } })],
  ["replaceForgottenPassword", () => ({ body: { token: LINK_TOKEN, newPassword: NEXT } })],
  ["resetPassword", () => ({ body: { token: RESET_TOKEN, newPassword: NEXT } })],
];

describe("a product without the password", () => {
  let app: Awaited<ReturnType<typeof appWith>>;
  beforeAll(async () => {
    app = await appWith(NO_PASSWORD);
  });

  it.each(passwordCalls)("better-auth's %s is refused", async (name, input) => {
    await unchanged(() => expect(app.api[name]!({ ...input(), headers: device.headers })).rejects.toMatchObject(OFF));
  });

  it("has the whole list above", async () => {
    const { ROUTE_NEEDS } = await import("@/server/auth-routes");
    const needing = Object.entries(app.api).filter(([name, endpoint]) => ROUTE_NEEDS[(endpoint as { path?: string }).path ?? name] === "password");
    expect(needing.map(([name]) => name).sort()).toEqual(passwordCalls.map(([name]) => name).sort());
  });

  it.each([
    ["/sign-in/email", () => ({ email: ada.email, password: PASSWORD })],
    ["/reset-password", () => ({ token: RESET_TOKEN, newPassword: NEXT })],
    ["/change-password", () => ({ currentPassword: PASSWORD, newPassword: NEXT })],
  ])("%s over HTTP is refused, if it were ever mounted", async (path, body) => {
    const headers = new Headers({ cookie: device.headers.get("cookie")!, "content-type": "application/json", origin: "http://localhost:3397" });
    const request = new Request(`http://localhost:3397/api/auth${path}`, { method: "POST", headers, body: JSON.stringify(body()) });
    const res = await unchanged(() => app.auth.handler(request));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "SIGN_IN_METHOD_OFF" });
  });

  it("our own actions say so, before the limiter counts anything", async () => {
    const { logIn, signUp: register } = await import("@/app/(auth)/actions");
    const { checkLogin } = await import("@/server/rate-limit");
    const counted = vi.spyOn(checkLogin, "run");
    expect(await unchanged(() => logIn(undefined, form({ email: ada.email, password: PASSWORD })))).toEqual({ error: METHOD_OFF });
    const person = { name: "New", email: "new-person@example.test", password: PASSWORD, workspace: "New", timezone: "UTC" };
    expect(await unchanged(() => register(undefined, form(person)))).toEqual({ error: METHOD_OFF });

    const { changeMyPassword } = await import("@/server/sessions");
    const change = { currentPassword: PASSWORD, newPassword: NEXT, confirmPassword: NEXT };
    expect(await unchanged(() => changeMyPassword(device.session, change, { headers: device.headers, ip: null }))).toEqual({ ok: false, error: "not-available" });
    const { deleteMyAccount } = await import("@/server/account-deletion");
    expect(await unchanged(() => deleteMyAccount(device.session, PASSWORD, { account: device.session.user.id, goes: [] }, { headers: device.headers, ip: null }))).toEqual({ ok: false, code: "not-available" });
    expect(counted).not.toHaveBeenCalled();
  });

  it("no password is reset, with email switched on too", async () => {
    vi.stubEnv("EMAIL_TRANSPORT", "mailbox");
    try {
      const { requestPasswordReset, resetPasswordWithLink } = await import("@/server/password-reset");
      expect(await unchanged(() => requestPasswordReset(ada.email, null))).toEqual({ ok: false, reason: "off" });
      expect(await unchanged(() => resetPasswordWithLink(LINK_TOKEN, NEXT))).toBe("not-available");
    } finally {
      vi.stubEnv("EMAIL_TRANSPORT", "");
    }
  });

  it("the pages show no password field", async () => {
    for (const load of [() => import("@/app/(auth)/login/page"), () => import("@/app/(auth)/signup/page")]) {
      const Page = (await load()).default;
      const html = renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }));
      expect(html).toContain("<h1");
      expect(html).not.toMatch(/<form|type="password"/);
    }
  });

  it("whoever is signed in stays so, and can leave", async () => {
    const other = await db.sql<{ token: string }[]>`select token from session where user_id = ${ada.id}`;
    expect(other).toHaveLength(1);
    expect(await app.api.getSession!({ headers: device.headers })).toMatchObject({ user: { id: ada.id } });
    await app.api.revokeOtherSessions!({ headers: device.headers });
    expect(await app.api.getSession!({ headers: device.headers })).toMatchObject({ user: { id: ada.id } });
  });
});

describe("this product: the password alone", () => {
  let app: Awaited<ReturnType<typeof appWith>>;
  beforeAll(async () => {
    app = await appWith(AS_TODAY);
  });

  it.each([
    ["signInSocial", { body: { provider: "google", callbackURL: "/tracker" } }],
    ["signInSocial", { body: { provider: "google", idToken: { token: "x.y.z" } } }],
    ["callbackOAuth", { params: { id: "google" }, query: { code: "c", state: "s" }, method: "GET" }],
    ["linkSocialAccount", { body: { provider: "google", callbackURL: "/profile" } }],
    ["getAccessToken", { body: { providerId: "google" } }],
    ["refreshToken", { body: { providerId: "google" } }],
    ["accountInfo", { query: {} }],
    ["sendVerificationEmail", { body: { email: "someone@example.test" } }],
    ["verifyEmail", { query: { token: "x.y.z" } }],
  ])("better-auth's %s is refused", async (name, input) => {
    await unchanged(() => expect(app.api[name]!({ ...input, headers: device.headers })).rejects.toMatchObject(OFF));
  });

  it("the pages show the form, and the password signs in", async () => {
    const Page = (await import("@/app/(auth)/login/page")).default;
    expect(renderToStaticMarkup(await Page({ searchParams: Promise.resolve({}) }))).toContain('type="password"');
    expect(await app.api.signInEmail!({ body: { email: ada.email, password: PASSWORD } })).toMatchObject({ user: { id: ada.id } });
  });

  it("a forgotten password is reset with a link", async () => {
    const { resetPasswordWithLink } = await import("@/server/password-reset");
    expect(await resetPasswordWithLink(LINK_TOKEN, NEXT)).toBe("changed");
    expect(await app.api.signInEmail!({ body: { email: ada.email, password: NEXT } })).toMatchObject({ user: { id: ada.id } });
  });

  it("a flag never makes an address count as confirmed", async () => {
    const { id } = await signUp(db, "Flag Off");
    expect(await db.sql`select email_verified as confirmed from "user" where id = ${id}`).toEqual([{ confirmed: false }]);
  });
});
