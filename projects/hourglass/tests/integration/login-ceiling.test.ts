import { createHash } from "node:crypto";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from "vitest";

const url = inject("databaseUrl");
process.env.DATABASE_URL = url;
process.env.APP_ENV = "testing";
process.env.BETTER_AUTH_SECRET ??= "integration-test-secret-at-least-32-chars";
process.env.BETTER_AUTH_URL ??= "http://localhost:3000";

vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {}, delete: () => {}, has: () => false }),
}));

// Imported after DATABASE_URL is set: the module's pooled client reads it on first use.
const { createAttemptCeiling, createLoginGuard, sweepLoginAttempts } = await import("@/server/rate-limit");
type Guard = ReturnType<typeof createLoginGuard>;
type Outcome = Awaited<ReturnType<Guard["run"]>>;

const sql = postgres(url, { max: 4, onnotice: () => {} });
afterAll(async () => {
  await sql.end();
});

const BACKSTOP_MS = 300_000;
vi.setConfig({ testTimeout: BACKSTOP_MS });

const SEC = 1_000;
const MIN = 60 * SEC;
const DAY = 24 * 60 * MIN;
const BASE = Date.UTC(2030, 0, 1);

/** Each test gets a clock a year past the previous one, so a sweep still running from an earlier test can only delete that test's own rows. */
let t0 = BASE;
beforeEach(() => {
  t0 += 366 * DAY;
});

let counter = 0;
const fresh = (tag: string) => `${tag}-${process.pid}-${counter++}@example.test`;
const ipFor = (i: number) => `10.${(i >> 16) & 255}.${(i >> 8) & 255}.${i & 255}`;

/** The same formula as the app's `digest("acct", email)`, spelled out here on purpose: if the two drift, the tests fail. */
const acctKey = (email: string) => createHash("sha256").update(`acct\0${email}`).digest("base64url");

type Row = { attempts: number; windowEndsAt: number; blockedUntil: number | null; xmin: string; ctid: string };
async function row(email: string): Promise<Row | undefined> {
  const [r] = await sql<{ attempts: number; window_ends_at: Date; blocked_until: Date | null; xmin: string; ctid: string }[]>`
    select attempts, window_ends_at, blocked_until, xmin::text, ctid::text from login_attempts where key = ${acctKey(email)}`;
  return r && { attempts: r.attempts, windowEndsAt: r.window_ends_at.getTime(), blockedUntil: r.blocked_until?.getTime() ?? null, xmin: r.xmin, ctid: r.ctid };
}
const count = async (keys: string[]) => (await sql<{ n: number }[]>`select count(*)::int as n from login_attempts where key = any(${keys}::text[])`)[0]!.n;

const wrong = async () => false;
const right = async () => true;
const rejected = (o: Outcome) => o.ok === false && "rejected" in o;
const retry = (o: Outcome) => ("retryAfter" in o ? o.retryAfter : undefined);
const text = (o: Outcome) => (o.ok ? "ok" : "retryAfter" in o ? `retry ${o.retryAfter}` : "rejected" in o ? "rejected" : "invalid");

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

/**
 * `total` attempts that park inside `signIn` until `release`. `arrived` settles once every attempt has either reached
 * `signIn` or been refused without it, so a test inspects the guard when nothing is still on its way: no wall clock.
 */
function park(total: number) {
  const gate = deferred<boolean>();
  const arrived = deferred<undefined>();
  const firstReach = deferred<undefined>();
  let reached = 0;
  let refused = 0;
  const check = () => reached + refused === total && arrived.resolve(undefined);
  return {
    signIn: () => (reached++, firstReach.resolve(undefined), check(), gate.promise),
    track: (run: Promise<Outcome>) => run.then((o) => (refused++, check(), o)),
    arrived: arrived.promise,
    firstReach: firstReach.promise,
    reached: () => reached,
    release: (signedIn = false) => gate.resolve(signedIn),
  };
}

/** The owner's attempt, started and left waiting inside `signIn`. `reached` settles once it is in flight. */
function startOwner(g: Guard, email: string, at: number) {
  const gate = deferred<boolean>();
  const reached = deferred<undefined>();
  const outcome = g.run(null, email, () => (reached.resolve(undefined), gate.promise), at);
  return { reached: reached.promise, finish: (signedIn = true) => (gate.resolve(signedIn), outcome) };
}

/**
 * `n` counted failures, each from its own trusted IP so only the account ceiling could refuse one. Sixteen at a time, far
 * under the in-flight cap. A batch is held in `signIn` until all of it has passed the ceiling's read: a failure that
 * committed before a batch-mate's read would be counted twice (row and in flight) and refuse that attempt near 100.
 */
async function failFromIps(g: Guard, email: string, n: number, at: number, ipBase = 0): Promise<Outcome[]> {
  const out: Outcome[] = [];
  for (let i = 0; i < n; i += 16) {
    const size = Math.min(16, n - i);
    const attempts = park(size);
    const batch = Array.from({ length: size }, (_, j) => attempts.track(g.run(ipFor(ipBase + i + j), email, attempts.signIn, at)));
    await attempts.arrived;
    attempts.release();
    out.push(...(await Promise.all(batch)));
  }
  expect(out.filter(rejected)).toHaveLength(n);
  return out;
}

describe("the ceiling counts exactly 100 per window (test 1)", () => {
  it("(a) 150 concurrent attempts on one account: exactly 100 reach signIn, 50 get 900 s, and the row ends at 100 with the block", async () => {
    const g = createLoginGuard({ maxInFlight: 200 });
    const email = fresh("parallel");
    const attempts = park(150);
    const runs = Array.from({ length: 150 }, (_, i) => attempts.track(g.run(ipFor(i), email, attempts.signIn, t0)));
    await attempts.arrived;
    expect(attempts.reached()).toBe(100);
    attempts.release();
    const outcomes = await Promise.all(runs);
    expect(outcomes.filter(rejected)).toHaveLength(100);
    expect(outcomes.filter((o) => retry(o) === 900)).toHaveLength(50);
    expect(await row(email)).toMatchObject({ attempts: 100, windowEndsAt: t0 + DAY, blockedUntil: t0 + 15 * MIN });
  });

  it("(b) 150 concurrent fail() calls on one fresh key lose no increment", async () => {
    const ceiling = createAttemptCeiling();
    const email = fresh("increments");
    await Promise.all(Array.from({ length: 150 }, () => ceiling.fail(acctKey(email), t0)));
    expect((await row(email))?.attempts).toBe(150);
  });

  it("(c) two guards with the default cap, concurrent on one account: at most 132 reach signIn", async () => {
    const email = fresh("two-instances");
    const attempts = park(Infinity);
    const burst = (g: Guard, from: number) => Array.from({ length: 150 }, (_, i) => g.run(ipFor(from + i), email, attempts.signIn, t0));
    const runs = [...burst(createLoginGuard(), 0), ...burst(createLoginGuard(), 1_000)];
    await attempts.firstReach;
    attempts.release();
    await Promise.all(runs);
    expect(attempts.reached()).toBeLessThanOrEqual(132);
  });
});

describe("the ceiling lives in Postgres", () => {
  it("2. survives a restart: a brand-new guard is refused for the rest of the 15 minutes", async () => {
    const email = fresh("restart");
    const outcomes = await failFromIps(createLoginGuard(), email, 100, t0);
    expect(outcomes.every(rejected)).toBe(true);
    const afterRestart = await createLoginGuard().run(null, email, right, t0 + SEC);
    expect(retry(afterRestart)).toBeGreaterThanOrEqual(899);
  });

  it("3. can't be evicted: 3,500 attempts on 500 filler emails leave the victim blocked, then one attempt per 15 minutes", async () => {
    const victim = fresh("victim");
    const g = createLoginGuard({ delayEntries: 10 });
    await failFromIps(g, victim, 100, t0);
    // Four emails at a time (28 attempts, under the in-flight cap): the fillers don't depend on each other, and one at a
    // time makes the test's duration 7,000 database round trips in a row.
    for (let i = 0; i < 500; i += 4) {
      const attempts = Array.from({ length: 4 }, (_, k) => {
        const filler = fresh("filler");
        return Array.from({ length: 7 }, (_, j) => g.run(ipFor(100_000 + (i + k) * 7 + j), filler, wrong, t0 + 10 * SEC));
      }).flat();
      expect((await Promise.all(attempts)).filter(rejected)).toHaveLength(28);
    }
    expect(retry(await g.run(null, victim, right, t0 + 20 * SEC))).toBe(880);
    expect(retry(await g.run(null, victim, right, t0 + 15 * MIN - 1))).toBe(1);
    expect(rejected(await g.run(null, victim, wrong, t0 + 15 * MIN))).toBe(true);
    expect(retry(await g.run("203.0.113.9", victim, wrong, t0 + 15 * MIN + SEC))).toBe(900 - 1);
    expect(rejected(await g.run("203.0.113.10", victim, wrong, t0 + 30 * MIN))).toBe(true);
  }, BACKSTOP_MS);

  it("4. a 2/s poller with no IP for 24 h gets at most 196 attempts, at least 15 minutes apart after the 100th", async () => {
    const g = createLoginGuard();
    const email = fresh("poller");
    const allowed: number[] = [];
    for (let t = 0; t < DAY; t += 500) if (rejected(await g.run(null, email, wrong, t0 + t))) allowed.push(t);
    expect(allowed.length).toBeGreaterThanOrEqual(100);
    expect(allowed.length).toBeLessThanOrEqual(196);
    for (let i = 100; i < allowed.length; i++) expect(allowed[i]! - allowed[i - 1]!).toBeGreaterThanOrEqual(15 * MIN);
  }, BACKSTOP_MS);

  it("5. a 20/s poller for an hour gets at most 102", async () => {
    const g = createLoginGuard();
    const email = fresh("fast-poller");
    let allowed = 0;
    for (let t = 0; t < 60 * MIN; t += 50) if (rejected(await g.run(null, email, wrong, t0 + t))) allowed++;
    expect(allowed).toBeLessThanOrEqual(102);
  }, BACKSTOP_MS);

  it("6. five trusted IPs polling one email for an hour share one budget of 100 to 106", async () => {
    const g = createLoginGuard();
    const email = fresh("shared");
    let allowed = 0;
    for (let t = 0; t < 60 * MIN; t += 500) {
      for (let k = 0; k < 5; k++) if (rejected(await g.run(`198.51.100.${k}`, email, wrong, t0 + t))) allowed++;
    }
    expect(allowed).toBeGreaterThanOrEqual(100);
    expect(allowed).toBeLessThanOrEqual(106);
  }, BACKSTOP_MS);

  it("7. after 24 h the window resets and the next attempt is allowed with attempts = 1", async () => {
    const g = createLoginGuard();
    const email = fresh("reset");
    await failFromIps(g, email, 100, t0);
    expect(retry(await g.run(null, email, wrong, t0 + 20 * SEC))).toBeGreaterThanOrEqual(1);
    expect(rejected(await g.run(null, email, wrong, t0 + DAY + SEC))).toBe(true);
    expect(await row(email)).toMatchObject({ attempts: 1, blockedUntil: null });
  });
});

describe("a success writes nothing (tests 8, 9)", () => {
  it("8. 300 successes leave no row; then on a live row of 99 they leave xmin, ctid and every column untouched", async () => {
    const g = createLoginGuard();
    const email = fresh("qa");
    for (let i = 0; i < 300; i++) expect(await g.run(null, email, right, t0 + i)).toEqual({ ok: true });
    expect(await row(email)).toBeUndefined();
    expect([g.size(), g.pendingLanes(), g.pendingAccounts(), g.inFlight()]).toEqual([0, 0, 0, 0]);

    await failFromIps(g, email, 99, t0 + SEC);
    const before = await row(email);
    expect(before).toMatchObject({ attempts: 99, blockedUntil: null });
    for (let i = 0; i < 300; i++) expect(await g.run(null, email, right, t0 + 2 * SEC + i)).toEqual({ ok: true });
    expect(await row(email)).toEqual(before);
  });

  it("9. an owner's success after the 15-minute block writes nothing, and the owner's other devices aren't blocked by it", async () => {
    const g = createLoginGuard();
    const email = fresh("owner");
    await failFromIps(g, email, 100, t0);
    const blocked = (await row(email))!.blockedUntil;
    expect(blocked).toBe(t0 + 15 * MIN);
    expect(await g.run("203.0.113.1", email, right, t0 + 15 * MIN + 1)).toEqual({ ok: true });
    expect(await g.run("203.0.113.2", email, right, t0 + 15 * MIN + 2)).toEqual({ ok: true });
    expect((await row(email))!.blockedUntil).toBe(blocked);
  });
});

const BEFORE_ANY_OTHER_WINDOW = Date.UTC(1990, 0, 11);

describe("sweep (test 10)", () => {
  const insert = (email: string, attempts: number, windowEndsAt: number) =>
    sql`insert into login_attempts (key, attempts, window_ends_at) values (${acctKey(email)}, ${attempts}, ${new Date(windowEndsAt)})`;

  it("deletes expired rows and keeps live ones, in batches, and never a row that is being reset", async () => {
    const now = BEFORE_ANY_OTHER_WINDOW;
    const foreign = fresh("foreign");
    await insert(foreign, 3, Date.now() + DAY);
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

describe("what a stranger can see (tests 11, 12)", () => {
  const registered = `registered-${process.pid}@example.test`;
  beforeAll(async () => {
    const { getAuth } = await import("@/server/auth");
    await getAuth().api.signUpEmail({ body: { name: "Registered", email: registered, password: "correct-horse-42", timezone: "UTC" } });
  });

  async function wrongPasswordSignIn(email: string): Promise<boolean> {
    const { getAuth } = await import("@/server/auth");
    const { APIError } = await import("better-auth/api");
    try {
      await getAuth().api.signInEmail({ body: { email, password: "not-the-password" }, headers: new Headers() });
      return true;
    } catch (err) {
      if (err instanceof APIError) return false;
      throw err;
    }
  }

  it("11. a registered email and a never-registered one get identical verdict sequences over 120 failed attempts", async () => {
    const unknown = `nobody-${process.pid}@example.test`;
    const sequence = async (email: string) => {
      const g = createLoginGuard();
      const out: string[] = [];
      for (let i = 0; i < 120; i++) out.push(text(await g.run(ipFor(i), email, () => wrongPasswordSignIn(email), t0 + i)));
      return out;
    };
    const [a, b] = await Promise.all([sequence(registered), sequence(unknown)]);
    expect(a).toEqual(b);
    expect(a.filter((v) => v === "rejected")).toHaveLength(100);
    expect(a.filter((v) => v === "retry 900")).toHaveLength(20);
  }, BACKSTOP_MS);

  it("12. a malformed email like x!1@y.test is invalid and adds no row", async () => {
    const before = (await sql<{ n: number }[]>`select count(*)::int as n from login_attempts`)[0]!.n;
    const g = createLoginGuard();
    expect(await g.run(null, "x!1@y.test", wrong, t0)).toEqual({ ok: false, invalid: true });
    expect(await g.run(null, "x!1@y.test", right, t0)).toEqual({ ok: false, invalid: true });
    expect((await sql<{ n: number }[]>`select count(*)::int as n from login_attempts`)[0]!.n).toBe(before);
  });
});

describe("a prober can't tell an owner logged in (test 13)", () => {
  /** A prober with no trusted IP makes 6 failures at t0, then every `cadence` sends two attempts 1 s apart for 24 h. */
  async function world(withOwner: boolean, cadence: number) {
    const g = createLoginGuard();
    const email = fresh(`prober-${cadence}`);
    const verdicts: string[] = [];
    for (let i = 0; i < 6; i++) await g.run(null, email, wrong, t0);
    const pair = (k: number) => t0 + k * cadence;
    const owners = withOwner ? [t0 + 10 * MIN, pair(3) + 2 * SEC, pair(5) - SEC, pair(60)].sort((a, b) => a - b) : [];
    const ownerOutcomes: string[] = [];
    const flush = async (until: number) => {
      while (owners.length && owners[0]! <= until) ownerOutcomes.push(text(await g.run(null, email, right, owners.shift()!)));
    };
    for (let k = 1; pair(k) <= t0 + DAY; k++) {
      await flush(pair(k));
      verdicts.push(text(await g.run(null, email, wrong, pair(k))));
      await flush(pair(k) + SEC - 1);
      verdicts.push(text(await g.run(null, email, wrong, pair(k) + SEC)));
    }
    return { verdicts, attempts: (await row(email))?.attempts, ownerOutcomes };
  }

  it.each([
    ["every 15 minutes", 15 * MIN],
    ["every 14 min 50 s, which keeps the lane alive", 14 * MIN + 50 * SEC],
  ])("the prober's verdicts and the account's final count are identical with and without the owner's logins (%s)", async (_name, cadence) => {
    const control = await world(false, cadence);
    const withOwner = await world(true, cadence);
    expect(withOwner.ownerOutcomes.filter((o) => o === "ok").length).toBeGreaterThanOrEqual(3);
    expect(withOwner.ownerOutcomes).not.toContain("rejected");
    expect(withOwner.verdicts).toEqual(control.verdicts);
    expect(withOwner.attempts).toBe(control.attempts);
  }, BACKSTOP_MS);
});

describe("races with the owner's attempt (tests 13b, 13c, 13d)", () => {
  it("13b. a window opened during the owner's attempt ends at the stranger's time in both worlds", async () => {
    const world = async (withOwner: boolean) => {
      const g = createLoginGuard();
      const email = fresh("window");
      const owner = withOwner ? startOwner(g, email, t0) : undefined;
      await owner?.reached;
      expect(rejected(await g.run("198.51.100.1", email, wrong, t0 + 300))).toBe(true);
      await owner?.finish();
      const opened = await row(email);
      await failFromIps(g, email, 98, t0 + 300 + MIN, 10);
      const edge = t0 + 300 + DAY;
      const readout = [await g.run("203.0.113.1", email, wrong, edge - 100), await g.run("203.0.113.2", email, wrong, edge - 50)].map(text);
      return { attempts: opened?.attempts, windowEndsAt: opened?.windowEndsAt, readout };
    };
    const control = await world(false);
    expect(control).toEqual({ attempts: 1, windowEndsAt: t0 + 300 + DAY, readout: ["rejected", "retry 900"] });
    expect(await world(true)).toEqual(control);
  });

  it("13c. a window rolling over during the owner's attempt: the stranger's new-window attempt isn't erased", async () => {
    const world = async (withOwner: boolean) => {
      const g = createLoginGuard();
      const email = fresh("rollover");
      await failFromIps(g, email, 10, t0);
      const W = t0 + DAY;
      const owner = withOwner ? startOwner(g, email, W - 200) : undefined;
      await owner?.reached;
      expect(rejected(await g.run("198.51.100.1", email, wrong, W + 100))).toBe(true);
      await owner?.finish();
      return await row(email);
    };
    const control = await world(false);
    expect(control).toMatchObject({ attempts: 1, windowEndsAt: t0 + DAY + 100 + DAY, blockedUntil: null });
    const withOwner = await world(true);
    expect({ ...withOwner, xmin: "", ctid: "" }).toEqual({ ...control, xmin: "", ctid: "" });
  });

  it("13d. the ceiling half of the transient: a refused probe writes nothing, and nothing outlives the owner's attempt", async () => {
    const g = createLoginGuard();
    const email = fresh("transient");
    await failFromIps(g, email, 99, t0);
    const baseline = await row(email);
    const owner = startOwner(g, email, t0 + SEC);
    await owner.reached;
    const probe = await g.run("198.51.100.1", email, wrong, t0 + SEC + 50);
    expect(probe).toEqual({ ok: false, retryAfter: 900 });
    expect(await row(email)).toEqual(baseline);
    await owner.finish();
    expect(await row(email)).toEqual(baseline);
    expect(rejected(await g.run("198.51.100.2", email, wrong, t0 + 2 * SEC))).toBe(true);
    expect(await row(email)).toMatchObject({ attempts: 100, blockedUntil: t0 + 2 * SEC + 15 * MIN });
  });
});

describe("the in-flight cap bounds table growth (test 14)", () => {
  it("1,000 concurrent attempts on fresh emails: no row ahead of its hash, 32 in flight, exactly 32 rows after", async () => {
    const g = createLoginGuard();
    const emails = Array.from({ length: 1_000 }, () => fresh("cap"));
    const keys = emails.map(acctKey);
    const attempts = park(emails.length);
    const runs = emails.map((e, i) => attempts.track(g.run(ipFor(i), e, attempts.signIn, t0)));
    await attempts.arrived;
    expect(attempts.reached()).toBe(32);
    expect(await count(keys)).toBe(0);
    expect([g.inFlight(), g.pendingLanes(), g.pendingAccounts()]).toEqual([32, 32, 32]);
    attempts.release();
    const outcomes = await Promise.all(runs);
    expect(outcomes.filter((o) => retry(o) === 1)).toHaveLength(968);
    expect(await count(keys)).toBe(32);
    expect([g.inFlight(), g.pendingLanes(), g.pendingAccounts()]).toEqual([0, 0, 0]);
    expect(g.size()).toBe(32);
  });
});
