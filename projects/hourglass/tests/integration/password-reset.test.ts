// CLK-196: a forgotten password is set again through a link by email. Runs as the app's own database role, on a database
// of its own, because it reads every table whole. No worker runs, so no message leaves: the tests open the waiting ones.
import { randomUUID } from "node:crypto";
import { and, asc, eq, sql as dsql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { getDb } from "@/db/client";
import { account, emailOutbox, session, user, verification } from "@/db/schema";
import { emailKeys } from "@/server/email";
import { type AccountDb, changes, deleteAccount, holding, openAccountDb, PASSWORD, type Person, signIn, signUp, snapshot } from "./helpers/account-db";
import { holdRow, parkVerify, untilBlockedBy, whileHeld } from "./helpers/barrier";

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => {}, delete: () => {} }),
}));

const { getAuth } = await import("@/server/auth");
const { endLinks, issueLink, readLink } = await import("@/server/links");
const { mailer } = await import("@/server/mailer");
const { requestPasswordReset, resetPasswordWithLink } = await import("@/server/password-reset");
const { ANSWER_FLOOR_MS } = await import("@/server/steady-answer");
const { createLoginGuard } = await import("@/server/rate-limit");
const { changeMyPassword } = await import("@/server/sessions");
const { logIn } = await import("@/app/(auth)/actions");

const NEXT = "a brand new passphrase";
const OTHER = "another new passphrase";
const SENT = { ok: true };

let own: AccountDb;
let sql: AccountDb["sql"];
let db: AccountDb["db"];
beforeAll(async () => {
  own = await openAccountDb();
  ({ sql, db } = own);
  vi.stubEnv("EMAIL_TRANSPORT", "mailbox");
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.stubEnv("EMAIL_TRANSPORT", "mailbox");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await own?.close();
});

const keys = () => emailKeys(process.env.BETTER_AUTH_SECRET!);
const addressedTo = (address: string) => eq(emailOutbox.recipientKey, keys().recipientKey(address));
/** What waits for an address, oldest first, opened. */
async function mailTo(address: string) {
  const rows = await db.select().from(emailOutbox).where(and(addressedTo(address), eq(emailOutbox.state, "pending"))).orderBy(asc(emailOutbox.createdAt));
  return rows.map((r) => ({ kind: r.kind, expiresAt: r.expiresAt, ...keys().open(r.id, r.sealed!) }));
}
const linkIn = (mail: { text: string }) => new URL(/https?:\S+/.exec(mail.text)![0]);

/** Asks as the page does, and returns the token of the newest message. */
async function askedBy(p: Person): Promise<string> {
  expect(await requestPasswordReset(p.email, null)).toEqual(SENT);
  return linkIn((await mailTo(p.email)).at(-1)!).searchParams.get("token")!;
}

const sessionsOf = (p: Person) => db.$count(session, eq(session.userId, p.id));
const linksOf = (p: Person) => db.$count(verification, eq(verification.value, p.id));
const canSignIn = (p: Person, password: string) => getAuth().api.signInEmail({ body: { email: p.email, password } }).then(() => true, () => false);
const hashOf = async (p: Person) => (await db.select({ hash: account.password }).from(account).where(eq(account.userId, p.id)))[0]!.hash!;
const passwords = async () => (await getAuth().$context).password;
const isPassword = async (p: Person, password: string) => (await passwords()).verify({ hash: await hashOf(p), password });

/** The login form, with the password from before the reset. */
function logInWithOld(p: Person) {
  const form = new FormData();
  form.set("email", p.email);
  form.set("password", PASSWORD);
  return logIn(undefined, form);
}

async function unchanged<T>(act: () => Promise<T>): Promise<T> {
  const before = await snapshot(sql);
  const answer = await act();
  expect(changes(before, await snapshot(sql))).toEqual({});
  return answer;
}

describe("asking for a link", () => {
  it("a known and an unknown address get the same answer, neither before the floor", async () => {
    const ada = await signUp(own, "Ada Known");
    const timed = async (address: string) => {
      const start = performance.now();
      return { answer: await requestPasswordReset(address, null), ms: performance.now() - start };
    };
    const known = await timed(ada.email);
    const unknown = await unchanged(() => timed("nobody-here@example.test"));
    expect(unknown.answer).toEqual(known.answer);
    // A timer may fire a fraction of a millisecond early by this clock.
    for (const { ms } of [known, unknown]) expect(ms).toBeGreaterThanOrEqual(ANSWER_FLOOR_MS - 2);
    expect(await mailTo(ada.email)).toHaveLength(1);
  });

  it("sends one message with a link to this app that lasts 30 minutes, however the address is written", async () => {
    const ada = await signUp(own, "Ada Mail");
    await requestPasswordReset(` ${ada.email.toUpperCase()} `, null);
    const [mail, ...more] = await mailTo(ada.email);
    expect(more).toEqual([]);
    expect(mail).toMatchObject({ kind: "reset-password", to: ada.email });
    const link = linkIn(mail!);
    expect([link.origin, link.pathname, [...link.searchParams.keys()]]).toEqual(["http://localhost:3397", "/reset-password", ["token"]]);
    expect(link.searchParams.get("token")).toMatch(/^[\w-]{43}$/);
    expect(`${mail!.subject} ${mail!.text}`).not.toContain(ada.name);
    const [{ seconds }] = await sql<[{ seconds: number }]>`select extract(epoch from expires_at - created_at)::float as seconds from verification where value = ${ada.id}`;
    expect(seconds).toBe(30 * 60);
  });

  it("works while the database's clock is behind the app's, as after the host slept", async () => {
    const ada = await signUp(own, "Ada Asleep");
    const real = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => real() + 60 * 60_000);
    expect(await requestPasswordReset(ada.email, null)).toEqual(SENT);
    vi.restoreAllMocks();
    expect(await mailTo(ada.email)).toHaveLength(1);
  });

  it("no row holds the token", async () => {
    const token = await askedBy(await signUp(own, "Ada Sealed"));
    expect(holding(await snapshot(sql), token)).toEqual([]);
  });

  it("refuses the sixth request of 15 minutes for a known and an unknown address alike", async () => {
    const ada = await signUp(own, "Ada Often");
    const sixth = async (address: string) => {
      for (let i = 0; i < 5; i++) expect(await requestPasswordReset(address, null)).toEqual(SENT);
      return unchanged(() => requestPasswordReset(address, null));
    };
    const refused = { ok: false, retryAfter: expect.any(Number) as number };
    expect(await sixth(ada.email)).toEqual(refused);
    expect(await sixth("nobody-often@example.test")).toEqual(refused);
    expect(await mailTo(ada.email)).toHaveLength(5);
  });

  it("messages of other kinds don't use up the resets of a day, nor resets theirs", async () => {
    const ada = await signUp(own, "Ada Flooded");
    vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const queue = (kind: "confirm-email" | "reset-password") =>
      mailer().queue(getDb(), { kind, to: ada.email, content: { subject: "s", paragraphs: [], footer: "f" }, expiresAt: new Date(Date.now() + 60_000) });
    const fill = async (kind: "confirm-email" | "reset-password") => {
      for (let i = 0; i < 10; i++) {
        expect(await queue(kind)).toMatchObject({ ok: true });
        await db.update(emailOutbox).set({ createdAt: dsql`now() - interval '2 hours'` }).where(addressedTo(ada.email));
      }
      expect(await queue(kind)).toEqual({ ok: false, reason: "limited" });
    };
    const resets = async () => (await mailTo(ada.email)).filter((m) => m.kind === "reset-password").length;
    await fill("confirm-email");
    await askedBy(ada);
    expect(await resets()).toBe(1);

    await db.delete(emailOutbox).where(addressedTo(ada.email));
    await fill("reset-password");
    expect(await queue("confirm-email")).toMatchObject({ ok: true });
    // Over the limit looks the same from outside.
    expect(await requestPasswordReset(ada.email, null)).toEqual(SENT);
    expect(await resets()).toBe(10);
  });

  it("says that it is off when no email can be sent, and writes nothing", async () => {
    const ada = await signUp(own, "Ada Off");
    vi.stubEnv("EMAIL_TRANSPORT", "");
    for (const address of [ada.email, "nobody-off@example.test"]) expect(await unchanged(() => requestPasswordReset(address, null))).toEqual({ ok: false, reason: "off" });
  });

  it("with a real provider, leaves out an address under .test, which nobody reads", async () => {
    const [demo, real] = [await signUp(own, "Ada Demo"), await signUp(own, "Ada Real", "ada-real@example.com")];
    for (const [name, value] of Object.entries({ EMAIL_TRANSPORT: "http", EMAIL_HTTP_URL: "https://mail.invalid/send", EMAIL_HTTP_KEY: "not-a-key", EMAIL_FROM: "app@example.com" })) vi.stubEnv(name, value);
    expect(await unchanged(() => requestPasswordReset(demo.email, null))).toEqual(SENT);
    expect(await requestPasswordReset(real.email, null)).toEqual(SENT);
    expect(await mailTo(real.email)).toHaveLength(1);
  });

  it("clears links that ran out more than a day ago, and no other", async () => {
    const [ada, bea] = [await signUp(own, "Ada Tidy"), await signUp(own, "Bea Tidy")];
    for (const ago of ["25 hours", "1 hour"]) await sql`insert into verification (id, identifier, value, expires_at) values (${randomUUID()}, ${ago}, ${bea.id}, now() - ${ago}::interval)`;
    await askedBy(ada);
    expect((await db.select().from(verification).where(eq(verification.value, bea.id))).map((v) => v.identifier)).toEqual(["1 hour"]);
  });
});

describe("using a link", () => {
  it("sets the password, ends every session, confirms the address and says so by email", async () => {
    const ada = await signUp(own, "Ada Resets");
    const bea = await signUp(own, "Bea Bystander");
    for (const p of [ada, ada, bea]) await signIn(p);
    await db.update(user).set({ mustConfirmEmail: true }).where(eq(user.id, ada.id));
    const token = await askedBy(ada);
    const before = await snapshot(sql);

    expect(await resetPasswordWithLink(token, NEXT)).toBe("changed");

    const diff = changes(before, await snapshot(sql));
    expect(Object.keys(diff).sort()).toEqual(["account", "email_outbox", "session", "user", "verification"]);
    for (const table of ["account", "session"]) expect(diff[table]!.gone.every((row) => row.user_id === ada.id)).toBe(true);
    expect([await sessionsOf(ada), await sessionsOf(bea), await linksOf(ada)]).toEqual([0, 1, 0]);
    expect((await db.select().from(user).where(eq(user.id, ada.id)))[0]).toMatchObject({ emailVerified: true });
    expect([await canSignIn(ada, PASSWORD), await canSignIn(ada, NEXT), await canSignIn(bea, PASSWORD)]).toEqual([false, true, true]);
    const mail = await mailTo(ada.email);
    expect(mail.map((m) => m.kind)).toEqual(["reset-password", "password-changed"]);
    expect(mail[1]!.text).not.toContain("http");
  });

  it("works once", async () => {
    const ada = await signUp(own, "Ada Once");
    const token = await askedBy(ada);
    expect(await resetPasswordWithLink(token, NEXT)).toBe("changed");
    expect(await unchanged(() => resetPasswordWithLink(token, OTHER))).toBe("link-gone");
  });

  it("two uses at once: one changes the password", async () => {
    const ada = await signUp(own, "Ada Twice");
    const token = await askedBy(ada);
    const context = await passwords();
    const real = context.hash;
    const both = Promise.withResolvers<void>();
    let hashed = 0;
    // Neither goes on to its transaction before both have read the link.
    vi.spyOn(context, "hash").mockImplementation(async (password) => {
      if (++hashed === 2) both.resolve();
      await both.promise;
      return real(password);
    });
    const outcomes = await Promise.all([NEXT, OTHER].map((password) => resetPasswordWithLink(token, password)));
    expect([...outcomes].sort()).toEqual(["changed", "link-gone"]);
    expect(await isPassword(ada, outcomes[0] === "changed" ? NEXT : OTHER)).toBe(true);
    expect((await mailTo(ada.email)).filter((m) => m.kind === "password-changed")).toHaveLength(1);
  });

  it("opening it changes nothing, as often as it is opened", async () => {
    const ada = await signUp(own, "Ada Scanned");
    const token = await askedBy(ada);
    for (let i = 0; i < 2; i++) expect(await unchanged(() => readLink(getDb(), "reset-password", token))).toEqual({ userId: ada.id });
    expect(await resetPasswordWithLink(token, NEXT)).toBe("changed");
  });

  it("an expired, a forged and a confirmation link are refused, and no password is hashed for them", async () => {
    const ada = await signUp(own, "Ada Forged");
    const good = await askedBy(ada);
    const expired = await askedBy(ada);
    const [newest] = await sql<{ id: string }[]>`select id from verification where value = ${ada.id} order by created_at desc limit 1`;
    await sql`update verification set expires_at = now() where id = ${newest!.id}`;
    const { token: confirmation } = await issueLink(getDb(), "confirm-email", ada.id);
    const hash = vi.spyOn(await passwords(), "hash");
    const changed = (good.startsWith("A") ? "B" : "A") + good.slice(1);
    for (const token of [expired, changed, confirmation, "", "x", `${good}A`, `${good}\n`, "%_".repeat(20), "é".repeat(43), good.repeat(5000)]) {
      expect(await unchanged(() => resetPasswordWithLink(token, NEXT)), token.slice(0, 50)).toBe("link-gone");
    }
    expect(hash).not.toHaveBeenCalled();
    expect(await resetPasswordWithLink(good, NEXT)).toBe("changed");
  });

  it("one that expires while the new password is hashed is refused", async () => {
    const ada = await signUp(own, "Ada Late");
    const token = await askedBy(ada);
    const context = await passwords();
    const real = context.hash;
    vi.spyOn(context, "hash").mockImplementationOnce(async (password) => {
      await sql`update verification set expires_at = now() where value = ${ada.id}`;
      return real(password);
    });
    expect(await resetPasswordWithLink(token, NEXT)).toBe("link-gone");
    expect(await isPassword(ada, PASSWORD)).toBe(true);
  });

  it.each([["too short", "1234567"], ["too long", "x".repeat(129)]])("a new password that is %s leaves the link as it is", async (_, password) => {
    const token = await askedBy(await signUp(own, "Ada Shape"));
    expect(await unchanged(() => resetPasswordWithLink(token, password))).toBe("invalid-new");
    expect(await resetPasswordWithLink(token, NEXT)).toBe("changed");
  });

  it("a login that was checking the old password ends up signed out", async () => {
    const ada = await signUp(own, "Ada Racing");
    const token = await askedBy(ada);
    const parked = parkVerify(await passwords());
    const login = logInWithOld(ada);
    await parked.reached;
    expect(await resetPasswordWithLink(token, NEXT)).toBe("changed");
    parked.release();
    expect(await login).toEqual({ error: "Invalid email or password." });
    expect(await sessionsOf(ada)).toBe(0);
  });

  it("a login that arrives while the sessions are being ended keeps none", async () => {
    const ada = await signUp(own, "Ada Midway");
    const other = await signIn(ada);
    const token = await askedBy(ada);
    const held = await holdRow(sql, "session", other.session.sessionId);
    const reset = resetPasswordWithLink(token, NEXT);
    await untilBlockedBy(sql, held.pid, 1);
    const login = logInWithOld(ada).catch((error: unknown) => error);
    // Without the lock on the person's row the login gets through here instead of waiting.
    await Promise.race([login, untilBlockedBy(sql, held.pid, 2)]);
    await held.release();
    expect(await reset).toBe("changed");
    expect(await login).toEqual({ error: "Invalid email or password." });
    expect(await sessionsOf(ada)).toBe(0);
  });

  it("an error at the last step leaves the link, the password and the sessions", async () => {
    const ada = await signUp(own, "Ada Undone");
    await signIn(ada);
    const token = await askedBy(ada);
    await sql.unsafe(`create function refuse_mail() returns trigger language plpgsql as $$ begin raise exception 'planted'; end $$;
      create trigger refuse_mail before insert on email_outbox for each row execute function refuse_mail()`);
    try {
      await unchanged(() => expect(resetPasswordWithLink(token, NEXT)).rejects.toThrow());
    } finally {
      await sql.unsafe("drop trigger refuse_mail on email_outbox; drop function refuse_mail()");
    }
    expect(await resetPasswordWithLink(token, NEXT)).toBe("changed");
  });
});

describe("older links", () => {
  it("one request leaves the links of the others, and using one ends them all", async () => {
    const ada = await signUp(own, "Ada Several");
    const [first, second] = [await askedBy(ada), await askedBy(ada)];
    await issueLink(getDb(), "confirm-email", ada.id);
    expect(await linksOf(ada)).toBe(3);
    expect(await resetPasswordWithLink(first, NEXT)).toBe("changed");
    expect(await linksOf(ada)).toBe(0);
    expect(await resetPasswordWithLink(second, OTHER)).toBe("link-gone");
  });

  it("a password change in Profile ends them, and nobody else's", async () => {
    const [ada, bea] = [await signUp(own, "Ada Changes"), await signUp(own, "Bea Keeps")];
    const [token] = [await askedBy(ada), await askedBy(bea)];
    const device = await signIn(ada);
    const input = { currentPassword: PASSWORD, newPassword: NEXT, confirmPassword: NEXT };
    expect(await changeMyPassword(device.session, input, { headers: device.headers, ip: null, guard: createLoginGuard() })).toEqual({ ok: true });
    expect([await linksOf(ada), await linksOf(bea)]).toEqual([0, 1]);
    expect(await resetPasswordWithLink(token, OTHER)).toBe("link-gone");
  });

  it("endLinks takes nothing of anybody else", async () => {
    const [ada, bea] = [await signUp(own, "Ada Ends"), await signUp(own, "Bea Stays")];
    for (const p of [ada, bea]) await issueLink(getDb(), "confirm-email", p.id);
    await getDb().transaction((tx) => endLinks(tx, ada.id));
    expect([await linksOf(ada), await linksOf(bea)]).toEqual([0, 1]);
  });
});

describe("an account that is deleted", () => {
  const silent = () => vi.spyOn(process.stderr, "write").mockReturnValue(true);

  it.each(["mailbox", ""])("takes its links and the messages that still wait with it (EMAIL_TRANSPORT: '%s')", async (transport) => {
    silent();
    const [ada, bea] = [await signUp(own, "Ada Leaves"), await signUp(own, "Bea Remains")];
    const [token] = [await askedBy(ada), await askedBy(ada), await askedBy(bea)];
    const [sent] = await db.select().from(emailOutbox).where(addressedTo(ada.email)).limit(1);
    await db.update(emailOutbox).set({ state: "sent", sealed: null, settledAt: dsql`now()` }).where(eq(emailOutbox.id, sent!.id));
    vi.stubEnv("EMAIL_TRANSPORT", transport);

    expect(await deleteAccount(await signIn(ada))).toEqual({ ok: true });

    expect(await resetPasswordWithLink(token, NEXT)).toBe("link-gone");
    expect([await linksOf(ada), await linksOf(bea)]).toEqual([0, 1]);
    expect((await db.select().from(emailOutbox).where(addressedTo(ada.email))).map((m) => m.id)).toEqual([sent!.id]);
    expect(await mailTo(bea.email)).toHaveLength(1);
  });

  /** A deletion that has emptied the row and not committed yet. */
  const deleting = (p: Person) => async (tx: Parameters<Parameters<typeof whileHeld>[1]>[0]) => {
    await tx`select 1 from "user" where id = ${p.id} for update`;
    await tx`update "user" set deleted_at = now() where id = ${p.id}`;
  };

  it("a request behind the deletion writes no link and no message", async () => {
    const ada = await signUp(own, "Ada Asks");
    expect(await whileHeld(sql, deleting(ada), () => requestPasswordReset(ada.email, null))).toEqual(SENT);
    expect([await linksOf(ada), (await mailTo(ada.email)).length]).toEqual([0, 0]);
  });

  it("a reset behind the deletion changes nothing", async () => {
    const ada = await signUp(own, "Ada Behind");
    const token = await askedBy(ada);
    const before = await hashOf(ada);
    expect(await whileHeld(sql, deleting(ada), () => resetPasswordWithLink(token, NEXT))).toBe("link-gone");
    expect(await hashOf(ada)).toBe(before);
    expect((await mailTo(ada.email)).map((m) => m.kind)).toEqual(["reset-password"]);
  });
});
