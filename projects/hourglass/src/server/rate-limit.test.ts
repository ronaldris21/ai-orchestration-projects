import { describe, expect, it } from "vitest";
import { type AttemptCeiling, type CeilingRow, CONSUMER_DOMAINS, ceilingVerdict, createLimiter, createLinkGuard, createLoginGuard, createSignupGuard, type LoginOutcome, MAX_ENTRIES, SIGNUP_LIMITS, type Verdict } from "./rate-limit";

describe("createLimiter", () => {
  it("allows max attempts per window, then blocks until the window ends", () => {
    const l = createLimiter({ max: 10, windowMs: 15 * 60_000 });
    const t0 = 1_000_000;
    for (let i = 0; i < 10; i++) expect(l.hit("k", t0 + i)).toBe(true);
    expect(l.hit("k", t0 + 11)).toBe(false);
    expect(l.retryAfter("k", t0 + 11)).toBeGreaterThan(14 * 60);
    expect(l.hit("other", t0 + 11)).toBe(true);
    expect(l.hit("k", t0 + 15 * 60_000)).toBe(true);
    expect(l.retryAfter("k", t0 + 15 * 60_000)).toBe(0);
  });

  it("reset clears a key", () => {
    const l = createLimiter({ max: 1, windowMs: 1000 });
    expect(l.hit("k", 0)).toBe(true);
    expect(l.hit("k", 1)).toBe(false);
    l.reset("k");
    expect(l.hit("k", 2)).toBe(true);
  });
});

const OK: Verdict = { ok: true };
const REJECTED: LoginOutcome = { ok: false, rejected: true };
const SIGNED_IN: LoginOutcome = { ok: true };
type Guard = ReturnType<typeof createLoginGuard>;
type Call = { key: string; now: number };

const wrong = async () => false;
const right = async () => true;
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** A ceiling that records every call; `check` answers `verdict` unless a test swaps it. */
function stubCeiling(verdict: Verdict = OK) {
  const calls = { check: [] as (Call & { others: number })[], fail: [] as Call[], sweeps: 0 };
  const ceiling: AttemptCeiling & { verdict: Verdict; failWith?: Error; checkWith?: Error } = {
    verdict,
    async check(key, now, others) {
      calls.check.push({ key, now, others });
      if (ceiling.checkWith) throw ceiling.checkWith;
      return ceiling.verdict;
    },
    async fail(key, now) {
      calls.fail.push({ key, now });
      if (ceiling.failWith) throw ceiling.failWith;
    },
    sweepSoon() {
      calls.sweeps += 1;
    },
  };
  return { ceiling, calls };
}

function newGuard(opts: { delayEntries?: number; maxInFlight?: number } = {}) {
  const stub = stubCeiling();
  return { g: createLoginGuard({ ...opts, ceiling: stub.ceiling }), ...stub };
}

/** `n` wrong-password runs one after the other, each at the same instant `at` (ms apart when `stepMs` is set). */
async function failN(g: Guard, ip: string | null, email: string, n: number, at = 0, stepMs = 0): Promise<LoginOutcome[]> {
  const out: LoginOutcome[] = [];
  for (let i = 0; i < n; i++) out.push(await g.run(ip, email, wrong, at + i * stepMs));
  return out;
}

describe("ceilingVerdict", () => {
  const live = (attempts: number, blockedUntil: number | null = null): CeilingRow => ({ attempts, windowEndsAt: 10_000_000, blockedUntil });
  const now = 1_000_000;

  it("allows an account with no row", () => {
    expect(ceilingVerdict(undefined, now, 0)).toEqual(OK);
    expect(ceilingVerdict(undefined, now, 99)).toEqual(OK);
  });

  it("refuses a live row whose block is in the future, with the remaining seconds", () => {
    expect(ceilingVerdict(live(100, now + 61_000), now, 0)).toEqual({ ok: false, retryAfter: 61 });
    expect(ceilingVerdict(live(100, now + 100), now, 0)).toEqual({ ok: false, retryAfter: 1 });
  });

  it("counts the attempts in flight: an attempt that will be the 100th makes the next one wait 15 minutes", () => {
    expect(ceilingVerdict(live(99), now, 0)).toEqual(OK);
    expect(ceilingVerdict(live(99), now, 1)).toEqual({ ok: false, retryAfter: 900 });
    expect(ceilingVerdict(live(50), now, 50)).toEqual({ ok: false, retryAfter: 900 });
    expect(ceilingVerdict(live(50), now, 49)).toEqual(OK);
  });

  it("a row at 100 whose block has passed allows one attempt when nothing else is in flight", () => {
    expect(ceilingVerdict(live(100, now - 1), now, 0)).toEqual(OK);
    expect(ceilingVerdict(live(100, now - 1), now, 1)).toEqual({ ok: false, retryAfter: 900 });
  });

  it("an expired window counts as no row", () => {
    const expired: CeilingRow = { attempts: 150, windowEndsAt: now, blockedUntil: now + 500_000 };
    expect(ceilingVerdict(expired, now, 0)).toEqual(OK);
    expect(ceilingVerdict(expired, now, 99)).toEqual(OK);
  });
});

describe("createLoginGuard", () => {
  it("lets the first 5 failures through with no delay", async () => {
    const { g } = newGuard();
    for (const outcome of await failN(g, null, "a@example.test", 5)) expect(outcome).toEqual(REJECTED);
  });

  it("only failures count, so 30 logins in 15 minutes are never blocked and leave nothing behind", async () => {
    const { g, calls } = newGuard();
    for (let i = 0; i < 30; i++) expect(await g.run("203.0.113.7", "qa@example.test", right, i * 1_000)).toEqual(SIGNED_IN);
    expect([g.size(), g.pendingLanes(), g.pendingAccounts(), g.inFlight()]).toEqual([0, 0, 0, 0]);
    expect(calls.fail).toEqual([]);
    expect(calls.sweeps).toBe(0);
  });

  it("a success leaves the lane as it was: 3 failures, a success, then exactly what 3 failures alone give", async () => {
    const readout = async (withOwner: boolean) => {
      const { g } = newGuard();
      await failN(g, null, "a@example.test", 3, 0, 1);
      if (withOwner) expect(await g.run(null, "a@example.test", right, 10)).toEqual(SIGNED_IN);
      return { outcomes: await failN(g, null, "a@example.test", 5, 100, 1), size: g.size() };
    };
    const control = await readout(false);
    expect(control.outcomes.map((o) => ("retryAfter" in o ? o.retryAfter : "rejected"))).toEqual(["rejected", "rejected", "rejected", 1, 1]);
    expect(await readout(true)).toEqual(control);
  });

  it("blocks until the delay is over, then allows the next attempt (no lockout)", async () => {
    const { g } = newGuard();
    await failN(g, null, "a@example.test", 6, 0);
    expect(await g.run(null, "a@example.test", wrong, 0)).toEqual({ ok: false, retryAfter: 1 });
    expect(await g.run(null, "a@example.test", right, 1_500)).toEqual(SIGNED_IN);
    expect(await g.run(null, "a@example.test", right, 1_600)).toEqual(SIGNED_IN);
  });

  it("progressive delay after the 5th failure: 1, 2, 4, 8, 16 s, then a 30 s cap; blocked attempts aren't counted", async () => {
    const { g, calls } = newGuard();
    await failN(g, null, "a@example.test", 5, 0);
    let now = 0;
    const delays: number[] = [];
    for (let i = 0; i < 7; i++) {
      expect(await g.run(null, "a@example.test", wrong, now)).toEqual(REJECTED);
      const blocked = await g.run(null, "a@example.test", wrong, now);
      if (blocked.ok || !("retryAfter" in blocked)) throw new Error("expected a delay");
      expect(await g.run(null, "a@example.test", wrong, now)).toEqual(blocked);
      delays.push(blocked.retryAfter);
      now += blocked.retryAfter * 1_000;
    }
    expect(delays).toEqual([1, 2, 4, 8, 16, 30, 30]);
    expect(calls.fail).toHaveLength(12);
  });

  it("the delay ends once the failures stop: the next attempt after it runs", async () => {
    const { g } = newGuard();
    await failN(g, null, "victim@example.test", 40, 0);
    expect(await g.run(null, "victim@example.test", right, 0)).toMatchObject({ ok: false });
    expect(await g.run(null, "victim@example.test", right, 30_001)).toEqual(SIGNED_IN);
  });

  it("failures expire 15 minutes after the last one", async () => {
    const { g } = newGuard();
    await failN(g, null, "a@example.test", 8, 0);
    for (const outcome of await failN(g, null, "a@example.test", 5, 15 * 60_000 + 1, 1)) expect(outcome).toEqual(REJECTED);
  });

  it("without a trusted IP the delay is per email however the request is dressed up", async () => {
    const { g } = newGuard();
    await failN(g, null, "victim@example.test", 6);
    expect(await g.run(null, "Victim@Example.test", wrong, 0)).toMatchObject({ ok: false, retryAfter: 1 });
    expect(await g.run(null, "someone-else@example.test", wrong, 0)).toEqual(REJECTED);
  });

  it("with a trusted IP the delay is per email and IP", async () => {
    const { g } = newGuard();
    await failN(g, "203.0.113.7", "a@example.test", 6);
    expect(await g.run("203.0.113.7", "a@example.test", wrong, 0)).toMatchObject({ ok: false });
    expect(await g.run("203.0.113.8", "a@example.test", wrong, 0)).toEqual(REJECTED);
  });

  it("parallel attempts can't beat the delay: the pending count lets 6 through and the 7th gets 1 second", async () => {
    const { g, calls } = newGuard();
    const gate = deferred<boolean>();
    const runs = Array.from({ length: 20 }, () => g.run(null, "a@example.test", () => gate.promise, 0));
    await tick();
    expect(calls.check).toHaveLength(6);
    gate.resolve(false);
    const outcomes = await Promise.all(runs);
    expect(outcomes.filter((o) => o.ok === false && "rejected" in o)).toHaveLength(6);
    expect(outcomes.filter((o) => "retryAfter" in o && o.retryAfter === 1)).toHaveLength(14);
    expect(g.size()).toBe(1);
    expect(await g.run(null, "a@example.test", wrong, 0)).toEqual({ ok: false, retryAfter: 1 });
    expect(await g.run(null, "a@example.test", wrong, 1_001)).toEqual(REJECTED);
  });

  it("calls the ceiling's sweep once per failure (rejected, ceiling refusal, throw) and never on a success", async () => {
    const { g, ceiling, calls } = newGuard();
    await g.run(null, "a@example.test", right, 0);
    expect(calls.sweeps).toBe(0);
    await g.run(null, "b@example.test", wrong, 0);
    expect(calls.sweeps).toBe(1);
    ceiling.verdict = { ok: false, retryAfter: 900 };
    await g.run(null, "c@example.test", right, 0);
    expect(calls.sweeps).toBe(2);
    ceiling.verdict = OK;
    await expect(g.run(null, "d@example.test", async () => { throw new Error("db down"); }, 0)).rejects.toThrow("db down");
    expect(calls.sweeps).toBe(3);
  });

  it("counts a failure in the ceiling only after a rejected password or a signIn throw, never on a success, a refusal or a check throw", async () => {
    const { g, ceiling, calls } = newGuard();
    await g.run(null, "a@example.test", right, 0);
    expect(calls.fail).toHaveLength(0);
    await g.run(null, "b@example.test", wrong, 0);
    expect(calls.fail).toHaveLength(1);
    await expect(g.run(null, "c@example.test", async () => { throw new Error("boom"); }, 0)).rejects.toThrow("boom");
    expect(calls.fail).toHaveLength(2);
    ceiling.verdict = { ok: false, retryAfter: 900 };
    await g.run(null, "d@example.test", wrong, 0);
    expect(calls.fail).toHaveLength(2);
    ceiling.verdict = OK;
    ceiling.checkWith = new Error("db down");
    await expect(g.run(null, "e@example.test", right, 0)).rejects.toThrow("db down");
    expect(calls.fail).toHaveLength(2);
    expect([g.inFlight(), g.pendingLanes(), g.pendingAccounts()]).toEqual([0, 0, 0]);
  });

  it("hands the ceiling the number of attempts already in flight on the account: 0, 1 and 2 for three IPs", async () => {
    const { g, calls } = newGuard();
    const gate = deferred<boolean>();
    const runs = ["198.51.100.1", "198.51.100.2", "198.51.100.3"].map((ip) => g.run(ip, "a@example.test", () => gate.promise, 0));
    expect(g.pendingAccounts()).toBe(1);
    gate.resolve(true);
    await Promise.all(runs);
    expect(calls.check.map((c) => c.others)).toEqual([0, 1, 2]);
    expect(g.pendingAccounts()).toBe(0);
  });

  it("returns the ceiling's refusal and never calls signIn", async () => {
    const { g, ceiling } = newGuard();
    ceiling.verdict = { ok: false, retryAfter: 777 };
    let signIns = 0;
    expect(await g.run(null, "a@example.test", async () => (signIns++, true), 0)).toEqual({ ok: false, retryAfter: 777 });
    expect(signIns).toBe(0);
  });

  it("stores no key for a 1 MB email or a filler like x!1@y.test, calls nothing and says the input is invalid", async () => {
    const { g, calls } = newGuard();
    const huge = `${"a".repeat(1_000_000)}@example.test`;
    for (const email of [huge, "x!1@y.test"]) {
      expect(await g.run(null, email, right, 0)).toEqual({ ok: false, invalid: true });
      expect(await g.run("203.0.113.7", email, wrong, 0)).toEqual({ ok: false, invalid: true });
    }
    expect(calls.check).toEqual([]);
    expect(calls.fail).toEqual([]);
    expect([g.size(), g.pendingLanes(), g.pendingAccounts(), g.inFlight()]).toEqual([0, 0, 0, 0]);
  });

  it("memory stays flat: 10,000 distinct failing attempts never exceed the hard cap", async () => {
    const { g } = newGuard({ delayEntries: 1_000 });
    for (let i = 0; i < 10_000; i++) await g.run(`198.51.100.${i % 250}`, `user${i}@example.test`, wrong, i);
    expect(g.size()).toBe(1_000);
    expect([g.pendingLanes(), g.pendingAccounts(), g.inFlight()]).toEqual([0, 0, 0]);
  });
});

const outcomeText = (o: LoginOutcome) => ("retryAfter" in o ? `retry ${o.retryAfter}` : "rejected" in o ? "rejected" : "ok" in o && o.ok ? "ok" : "invalid");

describe("a success leaves no trace in the delay lane (U-evict, U-trace)", () => {
  async function evictScenario(withOwner: boolean) {
    const { g } = newGuard({ delayEntries: 10 });
    const X = "x@example.test";
    await failN(g, null, X, 6, 0, 2_000);
    for (let i = 1; i <= 9; i++) await g.run(null, `f${i}@example.test`, wrong, 12_000 + i * 1_000);
    if (withOwner) await g.run(null, X, right, 81_000);
    await g.run(null, "f10@example.test", wrong, 82_000);
    const probes = [await g.run(null, X, wrong, 142_000), await g.run(null, X, wrong, 143_000)];
    return { probes: probes.map(outcomeText), size: g.size() };
  }

  it("U-evict: the owner's success doesn't move the lane in the eviction order", async () => {
    const control = await evictScenario(false);
    expect(control.probes).toEqual(["rejected", "rejected"]);
    expect(await evictScenario(true)).toEqual(control);
  });

  const tail = async (g: Guard, email: string, at: number, n: number) => (await failN(g, null, email, n, at, 1)).map(outcomeText);

  it("(a) six stranger failures, then an owner success: the stranger's next two verdicts equal the control's", async () => {
    const script = async (withOwner: boolean) => {
      const { g } = newGuard();
      await failN(g, null, "a@example.test", 6, 0, 1_000);
      if (withOwner) expect(await g.run(null, "a@example.test", right, 7_000)).toEqual(SIGNED_IN);
      return { verdicts: await tail(g, "a@example.test", 7_001, 2), size: g.size(), pending: g.pendingLanes() };
    };
    const control = await script(false);
    expect(control.verdicts).toEqual(["rejected", "retry 2"]);
    expect(await script(true)).toEqual(control);
  });

  it("(b) a stranger's failure during the owner's attempt: the lane ends with the stranger's failures only", async () => {
    const script = async (withOwner: boolean) => {
      const { g } = newGuard();
      await failN(g, null, "a@example.test", 2, 0, 1_000);
      const gate = deferred<boolean>();
      const owner = withOwner ? g.run(null, "a@example.test", () => gate.promise, 2_000) : undefined;
      expect(await g.run(null, "a@example.test", wrong, 2_100)).toEqual(REJECTED);
      gate.resolve(true);
      await owner;
      return { verdicts: await tail(g, "a@example.test", 3_000, 5), size: g.size(), pending: g.pendingLanes() };
    };
    const control = await script(false);
    expect(control.verdicts).toEqual(["rejected", "rejected", "rejected", "retry 1", "retry 1"]);
    expect(await script(true)).toEqual(control);
  });

  it("(b2) the transient's extent: a refused probe writes nothing, and nothing outlives the owner's attempt", async () => {
    const script = async (withOwner: boolean) => {
      const { g } = newGuard();
      await failN(g, null, "a@example.test", 6, 0, 1_000);
      const gate = deferred<boolean>();
      const owner = withOwner ? g.run(null, "a@example.test", () => gate.promise, 7_000) : undefined;
      let seen: LoginOutcome | undefined;
      if (withOwner) {
        seen = await g.run(null, "a@example.test", wrong, 7_050);
        expect(g.size()).toBe(1);
      }
      gate.resolve(true);
      await owner;
      return { seen, verdicts: await tail(g, "a@example.test", 7_100, 2), size: g.size(), pending: g.pendingLanes() };
    };
    const control = await script(false);
    const withOwner = await script(true);
    expect(withOwner.seen).toEqual({ ok: false, retryAfter: 2 });
    expect(withOwner.pending).toBe(0);
    expect({ ...withOwner, seen: undefined }).toEqual(control);
  });

  it.each([
    ["first resolved first", false],
    ["second resolved first", true],
  ])("(c) two owner attempts in flight while the lane is evicted: five probes match the control (%s)", async (_name, reverse) => {
    const script = async (withOwner: boolean) => {
      const { g } = newGuard({ delayEntries: 10 });
      const X = "x@example.test";
      await failN(g, null, X, 2, 0, 1_000);
      for (let i = 1; i <= 9; i++) await g.run(null, `f${i}@example.test`, wrong, 2_000 + i * 1_000);
      const gates = [deferred<boolean>(), deferred<boolean>()];
      const owners = withOwner ? gates.map((gate) => g.run(null, X, () => gate.promise, 11_000)) : [];
      for (const gate of reverse ? [...gates].reverse() : gates) gate.resolve(true);
      await Promise.all(owners);
      await g.run(null, "f10@example.test", wrong, 12_000);
      const probes = (await failN(g, null, X, 5, 72_000, 200)).map(outcomeText);
      return { probes, size: g.size(), pending: g.pendingLanes() };
    };
    const control = await script(false);
    expect(control.probes).toEqual(["rejected", "rejected", "rejected", "rejected", "rejected"]);
    expect(await script(true)).toEqual(control);
  });

  it("(d) six failures at t0 and an owner success at +10 min: the lane lives and dies on its own schedule", async () => {
    const MIN = 60_000;
    const script = async (withOwner: boolean, probeAt: number, n: number) => {
      const { g } = newGuard();
      await failN(g, null, "a@example.test", 6, 0);
      if (withOwner) expect(await g.run(null, "a@example.test", right, 10 * MIN)).toEqual(SIGNED_IN);
      return { verdicts: (await failN(g, null, "a@example.test", n, probeAt, 1_000)).map(outcomeText), size: g.size() };
    };
    const early = await script(false, 15 * MIN - 1_000, 2);
    expect(early.verdicts).toEqual(["rejected", "retry 1"]);
    expect(await script(true, 15 * MIN - 1_000, 2)).toEqual(early);
    const late = await script(false, 15 * MIN + 1_000, 5);
    expect(late.verdicts).toEqual(["rejected", "rejected", "rejected", "rejected", "rejected"]);
    expect(await script(true, 15 * MIN + 1_000, 5)).toEqual(late);
  });

  it("(e) the lane is evicted and restarted by a stranger during the owner's attempt: it holds the stranger's one failure", async () => {
    const script = async (withOwner: boolean) => {
      const { g } = newGuard({ delayEntries: 10 });
      const X = "x@example.test";
      await failN(g, null, X, 2, 0, 1_000);
      const gate = deferred<boolean>();
      const owner = withOwner ? g.run(null, X, () => gate.promise, 2_000) : undefined;
      for (let i = 1; i <= 10; i++) await g.run(null, `f${i}@example.test`, wrong, 2_000 + i * 1_000);
      expect(await g.run(null, X, wrong, 14_000)).toEqual(REJECTED);
      gate.resolve(true);
      await owner;
      return { verdicts: await tail(g, X, 15_000, 7), size: g.size(), pending: g.pendingLanes() };
    };
    const control = await script(false);
    expect(control.verdicts).toEqual(["rejected", "rejected", "rejected", "rejected", "rejected", "retry 1", "retry 1"]);
    expect(await script(true)).toEqual(control);
    expect((await script(true)).pending).toBe(0);
  });
});

describe("at most 32 logins in flight per process (U-cap)", () => {
  it("1,000 concurrent attempts: 32 reach the ceiling and signIn, the rest get the constant 1 second and write nothing", async () => {
    const { g, calls } = newGuard();
    await failN(g, null, "counted@example.test", 3, 0, 1);
    const sizeBefore = g.size();
    const gate = deferred<boolean>();
    let signIns = 0;
    const runs = Array.from({ length: 1_000 }, (_, i) =>
      g.run(null, `user${i}@example.test`, () => (signIns++, gate.promise), 10),
    );
    await tick();
    expect(signIns).toBe(32);
    expect(calls.check.slice(3)).toHaveLength(32);
    expect([g.inFlight(), g.pendingLanes(), g.pendingAccounts()]).toEqual([32, 32, 32]);
    expect(g.size()).toBe(sizeBefore);
    expect(calls.fail).toHaveLength(3);

    const constant = { ok: false, retryAfter: 1 };
    expect(await g.run(null, "fresh@example.test", wrong, 10)).toEqual(constant);
    expect(await g.run(null, "counted@example.test", wrong, 10)).toEqual(constant);
    expect(g.size()).toBe(sizeBefore);

    gate.resolve(false);
    const outcomes = await Promise.all(runs);
    expect(outcomes.filter((o) => "rejected" in o)).toHaveLength(32);
    expect(outcomes.filter((o) => "retryAfter" in o && o.retryAfter === 1)).toHaveLength(968);
    expect([g.inFlight(), g.pendingLanes(), g.pendingAccounts()]).toEqual([0, 0, 0]);
    expect(g.size()).toBe(sizeBefore + 32);
    expect(calls.fail).toHaveLength(3 + 32);
    expect(await g.run(null, "after@example.test", wrong, 20)).toEqual(REJECTED);

    const second = deferred<boolean>();
    const successes = Array.from({ length: 1_000 }, (_, i) => g.run(null, `ok${i}@example.test`, () => second.promise, 30));
    await tick();
    second.resolve(true);
    await Promise.all(successes);
    expect(g.size()).toBe(sizeBefore + 32 + 1);
    expect(calls.fail).toHaveLength(3 + 32 + 1);
  });

  it("a signIn that throws, and a ceiling.fail that throws, both release every slot", async () => {
    const { g, ceiling, calls } = newGuard();
    await expect(g.run(null, "a@example.test", async () => { throw new Error("signIn down"); }, 0)).rejects.toThrow("signIn down");
    expect([g.inFlight(), g.pendingLanes(), g.pendingAccounts()]).toEqual([0, 0, 0]);
    expect([g.size(), calls.fail.length]).toEqual([1, 1]);
    ceiling.failWith = new Error("fail down");
    await expect(g.run(null, "b@example.test", wrong, 0)).rejects.toThrow("fail down");
    expect([g.inFlight(), g.pendingLanes(), g.pendingAccounts()]).toEqual([0, 0, 0]);
  });
});

describe("createSignupGuard", () => {
  const MIN = 60_000;
  const WINDOW = 15 * MIN;
  const t0 = 1_000_000;
  const pass = (check: ReturnType<typeof createSignupGuard>, email: string, now = t0) => check(email, now).ok;

  it("allows 5 attempts per email per 15 minutes, then refuses with a retryAfter of at most 900 s, and reopens when the window ends", () => {
    const check = createSignupGuard();
    for (let i = 0; i < 5; i++) expect(check("a@flood.test", t0 + i).ok).toBe(true);
    const refused = check("a@flood.test", t0 + 10);
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.retryAfter).toBeGreaterThan(0);
      expect(refused.retryAfter).toBeLessThanOrEqual(900);
    }
    expect(check("a@flood.test", t0 + WINDOW - 1).ok).toBe(false);
    expect(check("a@flood.test", t0 + WINDOW).ok).toBe(true);
  });

  it("email keys are trimmed and case-insensitive", () => {
    const check = createSignupGuard();
    expect(pass(check, " A@Flood.TEST ")).toBe(true);
    expect(pass(check, "a@flood.test")).toBe(true);
    expect(pass(check, "A@FLOOD.test")).toBe(true);
    expect(pass(check, "a@Flood.test ")).toBe(true);
    expect(pass(check, " a@flood.TEST")).toBe(true);
    expect(pass(check, "a@flood.test")).toBe(false);
  });

  it("allows 20 attempts per domain across distinct emails, then refuses the 21st at that domain while another domain passes", () => {
    const check = createSignupGuard();
    for (let i = 0; i < 20; i++) expect(pass(check, `u${i}@Corp.Test`)).toBe(true);
    const refused = check("u20@corp.test", t0);
    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.retryAfter).toBeLessThanOrEqual(900);
    expect(pass(check, "u0@other.test")).toBe(true);
    expect(pass(check, "u20@corp.test", t0 + WINDOW)).toBe(true);
  });

  it.each(["gmail.com", "Outlook.COM", "icloud.com"])("consumer providers skip the domain tier (%s)", (host) => {
    const check = createSignupGuard();
    for (let i = 0; i < 25; i++) expect(pass(check, `user${i}@${host}`)).toBe(true);
    for (let i = 0; i < 5; i++) expect(pass(check, `same@${host}`)).toBe(true);
    expect(pass(check, `same@${host}`)).toBe(false);
  });

  describe("a sign-up through an invite bound to the same address", () => {
    const flood = (check: ReturnType<typeof createSignupGuard>, n: number) => {
      for (let i = 0; i < n; i++) expect(pass(check, `u${i}@corp.test`)).toBe(true);
    };

    it("skips the domain tier, while junk sign-ups at the domain are still refused", () => {
      const check = createSignupGuard();
      flood(check, 20);
      expect(check("x99@corp.test", t0).ok).toBe(false);
      expect(check("new@corp.test", t0, "new@corp.test").ok).toBe(true);
      expect(check("x99@corp.test", t0).ok).toBe(false);
    });

    it("gets no exemption from an invite for another address", () => {
      const check = createSignupGuard();
      flood(check, 20);
      expect(check("new@corp.test", t0, "other@corp.test").ok).toBe(false);
      expect(check("new@corp.test", t0, null).ok).toBe(false);
      expect(check("new@corp.test", t0, "").ok).toBe(false);
    });

    it("matches the addresses ignoring case and surrounding spaces", () => {
      const check = createSignupGuard();
      flood(check, 20);
      expect(check(" New@Corp.TEST ", t0, "new@corp.test").ok).toBe(true);
      expect(check("new2@corp.test", t0, " NEW2@corp.test ").ok).toBe(true);
    });

    it("records nothing in the domain tier", () => {
      const check = createSignupGuard();
      flood(check, 19);
      for (let i = 0; i < 5; i++) expect(check("new@corp.test", t0, "new@corp.test").ok).toBe(true);
      expect(pass(check, "u19@corp.test")).toBe(true);
      expect(pass(check, "u20@corp.test")).toBe(false);
    });

    it("is still limited per email", () => {
      const check = createSignupGuard();
      for (let i = 0; i < 5; i++) expect(check("new@corp.test", t0, "new@corp.test").ok).toBe(true);
      expect(check("new@corp.test", t0, "new@corp.test").ok).toBe(false);
    });

    it("is still limited by the global tier", () => {
      const check = createSignupGuard({ perEmail: { max: 5, windowMs: WINDOW }, perDomain: { max: 20, windowMs: WINDOW }, global: { max: 3, windowMs: WINDOW } });
      for (let i = 0; i < 3; i++) expect(check(`n${i}@corp.test`, t0, `n${i}@corp.test`).ok).toBe(true);
      expect(check("n3@corp.test", t0, "n3@corp.test").ok).toBe(false);
    });
  });

  it("one client draining its own email and domain leaves a different email at a different domain able to sign up", () => {
    const check = createSignupGuard();
    let passes = 0;
    for (let i = 0; i < 1000; i++) {
      const email = i < 5 ? "x@flood.test" : `x${i}@flood.test`;
      if (check(email, t0 + i).ok) passes += 1;
    }
    expect(passes).toBe(20);
    expect(check("x1@flood.test", t0 + 1001).ok).toBe(false);
    expect(check("new@other.test", t0 + 1002).ok).toBe(true);
  });

  it("refused attempts record nothing, in any tier, including a refusal by the global cap", () => {
    const limits = {
      perEmail: { max: 2, windowMs: WINDOW },
      perDomain: { max: 3, windowMs: WINDOW },
      global: { max: 5, windowMs: MIN },
    };
    const check = createSignupGuard(limits);
    for (let i = 0; i < 3; i++) expect(pass(check, `a${i}@d1.test`)).toBe(true);
    for (let i = 0; i < 10_000; i++) expect(pass(check, `z${i}@d1.test`)).toBe(false);
    expect(pass(check, "a@d2.test")).toBe(true);
    expect(pass(check, "b@d3.test")).toBe(true);
    expect(pass(check, "c@d4.test")).toBe(false);
    const later = t0 + MIN;
    expect(pass(check, "c@d4.test", later)).toBe(true);
    expect(pass(check, "c@d4.test", later)).toBe(true);
    expect(pass(check, "c@d4.test", later)).toBe(false);
    expect(pass(check, "x@d4.test", later)).toBe(true);
    expect(pass(check, "y@d4.test", later)).toBe(false);
  });

  it("a flood rotating email and domain stops at the global cap and reopens after its window", () => {
    const check = createSignupGuard();
    for (let i = 0; i < 250; i++) expect(pass(check, `a@d${i}.test`, t0 + i)).toBe(true);
    const refused = check("a@d250.test", t0 + 250);
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.retryAfter).toBeGreaterThan(0);
      expect(refused.retryAfter).toBeLessThanOrEqual(900);
    }
    expect(pass(check, "a@d250.test", t0 + WINDOW)).toBe(true);
  });

  it("SIGNUP_LIMITS keep the order and the memory bound", () => {
    for (const limits of Object.values(SIGNUP_LIMITS)) {
      expect(limits.perEmail.max).toBeLessThan(limits.perDomain.max);
      expect(limits.perDomain.max).toBeLessThan(limits.global.max);
      expect(new Set([limits.perEmail.windowMs, limits.perDomain.windowMs, limits.global.windowMs]).size).toBe(1);
      expect(2 * limits.global.max).toBeLessThanOrEqual(MAX_ENTRIES);
    }
    for (const key of ["perEmail", "perDomain", "global"] as const) {
      expect(SIGNUP_LIMITS.e2e[key].max).toBeGreaterThanOrEqual(SIGNUP_LIMITS.standard[key].max);
    }
    expect(SIGNUP_LIMITS.standard).toMatchObject({ perEmail: { max: 5 }, perDomain: { max: 20 }, global: { max: 250 } });
    expect(CONSUMER_DOMAINS.size).toBeGreaterThan(0);
    for (const domain of CONSUMER_DOMAINS) expect(domain).toMatch(/^[a-z0-9.-]+$/);
  });
});

describe("createLinkGuard", () => {
  const WINDOW = 15 * 60_000;
  const t0 = 1_000_000;

  it("allows 5 links per address per 15 minutes, in any spelling, and each purpose its own", () => {
    const check = createLinkGuard();
    for (let i = 0; i < 5; i++) expect(check("reset", i % 2 ? " A@Flood.TEST " : "a@flood.test", null, t0)).toEqual(OK);
    const refused = check("reset", "a@flood.test", null, t0 + 1000);
    expect(refused).toEqual({ ok: false, retryAfter: 899 });
    expect(check("confirm", "a@flood.test", null, t0)).toEqual(OK);
    expect(check("reset", "b@flood.test", null, t0)).toEqual(OK);
    expect(check("reset", "a@flood.test", null, t0 + WINDOW)).toEqual(OK);
  });

  it("allows 20 per known IP, and counts nothing together while the IP is unknown", () => {
    const check = createLinkGuard();
    for (let i = 0; i < 20; i++) expect(check("reset", `u${i}@a.test`, "192.0.2.1", t0)).toEqual(OK);
    expect(check("reset", "u20@a.test", "192.0.2.1", t0)).toMatchObject({ ok: false });
    expect(check("reset", "u20@a.test", "192.0.2.2", t0)).toEqual(OK);
    for (let i = 0; i < 25; i++) expect(check("reset", `v${i}@a.test`, null, t0)).toEqual(OK);
  });

  it("a request refused for its IP uses nothing of the address", () => {
    const check = createLinkGuard({ perEmail: { max: 1, windowMs: WINDOW }, perIp: { max: 1, windowMs: WINDOW } });
    expect(check("reset", "a@a.test", "192.0.2.1", t0)).toEqual(OK);
    expect(check("reset", "b@a.test", "192.0.2.1", t0).ok).toBe(false);
    expect(check("reset", "b@a.test", "192.0.2.2", t0)).toEqual(OK);
  });
});
