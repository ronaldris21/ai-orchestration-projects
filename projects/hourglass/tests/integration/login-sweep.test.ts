// The sweep deletes every row whose window has ended, whoever wrote it. This file runs on its own migrated database:
// on the shared one, a sweep that another test's failed login started, on its own clock, deletes rows these tests count.
import { createHash } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createMigratedThrowawayDb, type ThrowawayDb } from "../../scripts/lib/db";

const { sweepLoginAttempts } = await import("@/server/rate-limit");

let own: ThrowawayDb;
let sql: postgres.Sql;
beforeAll(async () => {
  own = await createMigratedThrowawayDb("ci");
  process.env.DATABASE_URL = own.url;
  sql = postgres(own.url, { max: 4, onnotice: () => {} });
});
afterAll(async () => {
  await sql?.end();
  await own?.drop();
});

const SEC = 1_000;
const DAY = 86_400 * SEC;
const BASE = Date.UTC(2030, 0, 1);

let counter = 0;
const fresh = (tag: string) => `${tag}-${counter++}@example.test`;
const acctKey = (email: string) => createHash("sha256").update(`acct\0${email}`).digest("base64url");
const count = async (keys: string[]) => (await sql<{ n: number }[]>`select count(*)::int as n from login_attempts where key = any(${keys}::text[])`)[0]!.n;
const row = async (email: string) => {
  const [r] = await sql<{ attempts: number; window_ends_at: Date }[]>`select attempts, window_ends_at from login_attempts where key = ${acctKey(email)}`;
  return r && { attempts: r.attempts, windowEndsAt: r.window_ends_at.getTime() };
};

describe("sweep (test 10 of login-ceiling.test.ts)", () => {
  const insert = (email: string, attempts: number, windowEndsAt: number) =>
    sql`insert into login_attempts (key, attempts, window_ends_at) values (${acctKey(email)}, ${attempts}, ${new Date(windowEndsAt)})`;

  it("deletes expired rows and keeps live ones, in batches, and never a row that is being reset", async () => {
    const now = BASE;
    const foreign = fresh("foreign");
    await insert(foreign, 3, now + 365 * DAY);
    const expired = Array.from({ length: 5 }, () => fresh("expired"));
    const live = Array.from({ length: 3 }, () => fresh("live"));
    for (const e of expired) await insert(e, 7, now - SEC);
    for (const e of live) await insert(e, 7, now + DAY);

    await sweepLoginAttempts(now);
    expect(await count(expired.map(acctKey))).toBe(0);
    expect(await count(live.map(acctKey))).toBe(3);
    expect(await sweepLoginAttempts(now)).toBe(0);

    const many = Array.from({ length: 30 }, () => fresh("batch"));
    for (const e of many) await insert(e, 1, now - SEC);
    expect(await sweepLoginAttempts(now, 10)).toBe(10);
    expect(await count(many.map(acctKey))).toBe(20);

    const resetting = fresh("resetting");
    await insert(resetting, 50, now - SEC);
    await sql.begin(async (tx) => {
      await tx`select 1 from login_attempts where key = ${acctKey(resetting)} for update`;
      await sweepLoginAttempts(now);
      await tx`update login_attempts set attempts = 1, window_ends_at = ${new Date(now + DAY)} where key = ${acctKey(resetting)}`;
    });
    expect(await row(resetting)).toMatchObject({ attempts: 1, windowEndsAt: now + DAY });
    expect(await count([acctKey(foreign)])).toBe(1);
  });
});
