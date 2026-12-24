import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import { afterAll, describe, expect, it, vi } from "vitest";
import { type CiSlot, SLOT_LOCK_OPTS, acquireCiSlot, withCiSlot } from "../../scripts/lib/ci-slots";
import { readEnvFile } from "../../scripts/lib/env";
import { HEARTBEAT_MS, acquireLock, acquireLockForTest, pgSession } from "../../scripts/lib/lock";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
// A unique prefix per test: a real `ci-slot-<k>` held by a running pipeline is never touched.
const newPrefix = () => `ci-slot-test-${randomBytes(4).toString("hex")}-`;
// Each prefix gets its own queue folder, so a real run's line in the main checkout is never joined by a test.
const queues = new Map<string, string>();
const queueFor = (prefix: string): string => {
  const dir = queues.get(prefix) ?? mkdtempSync(join(tmpdir(), "ci-slots-queue-"));
  queues.set(prefix, dir);
  return dir;
};
// A shell with CI_PRIORITY set (`CI_PRIORITY=release pnpm pipeline ci`) must not change these runs: they name their class.
const quick = (prefix: string, slots: number) => ({ prefix, queueDir: queueFor(prefix), priority: "normal" as const, slots, log: () => {}, sleep: () => sleep(10) });
const FIXTURE = join(import.meta.dirname, "fixtures", "ci-slot-run.ts");

const testingUrl = readEnvFile("testing").DATABASE_URL ?? "";
const admin = postgres(testingUrl, { max: 1, onnotice: () => {} });
afterAll(() => admin.end({ timeout: 1 }));
const sessions = async (prefix: string) => {
  const [row] = await admin<{ n: number }[]>`select count(*)::int as n from pg_stat_activity where application_name like ${`hglock ${prefix}%`}`;
  return row?.n ?? 0;
};

// A waiter whose progress is observable as events, not time: `waiting` resolves on its first "waiting for a CI slot" log,
// and `polls` counts its failed attempts (each one a real try against the server, paced by a short sleep).
function waiter(prefix: string, slots: number) {
  let polls = 0;
  let onWaiting: () => void = () => {};
  const waiting = new Promise<void>((resolve) => (onWaiting = resolve));
  const promise = acquireCiSlot({
    prefix,
    queueDir: queueFor(prefix),
    priority: "normal" as const,
    slots,
    log: (m) => m.startsWith("waiting for a CI slot") && onWaiting(),
    sleep: async () => {
      polls++;
      await sleep(10);
    },
  });
  return { promise, waiting, polls: () => polls };
}
const pollsPast = async (w: { polls: () => number }, n: number) => {
  const target = w.polls() + n;
  while (w.polls() < target) await sleep(10);
};

describe("CI slots: N machine-wide advisory locks on the testing server", () => {
  it("N = 1: the second run waits until the first releases", async () => {
    const prefix = newPrefix();
    const first = await acquireCiSlot(quick(prefix, 1));
    let second: CiSlot | undefined;
    const w = waiter(prefix, 1);
    const pending = w.promise.then((s) => (second = s));
    await w.waiting;
    expect(second).toBeUndefined();
    await first.release();
    await pending;
    expect(second?.index).toBe(0);
    await second?.release();
  });

  it("N = 2: two runs take both slots, the third waits for a release", async () => {
    const prefix = newPrefix();
    const a = await acquireCiSlot(quick(prefix, 2));
    const b = await acquireCiSlot(quick(prefix, 2));
    expect([a.index, b.index].sort()).toEqual([0, 1]);
    let third: CiSlot | undefined;
    const w = waiter(prefix, 2);
    const pending = w.promise.then((s) => (third = s));
    await w.waiting;
    expect(third).toBeUndefined();
    await b.release();
    await pending;
    expect(third?.index).toBe(b.index);
    await Promise.all([a.release(), third?.release()]);
  });

  it("N = 3: three runs hold slots at once", async () => {
    const prefix = newPrefix();
    const held = await Promise.all([1, 2, 3].map(() => acquireCiSlot(quick(prefix, 3))));
    expect(held.map((s) => s.index).sort()).toEqual([0, 1, 2]);
    expect(await sessions(prefix)).toBe(3);
    await Promise.all(held.map((s) => s.release()));
  });

  it("a slot is free again at once when fn throws", async () => {
    const prefix = newPrefix();
    await expect(withCiSlot(async () => { throw new Error("stage failed"); }, quick(prefix, 1))).rejects.toThrow("stage failed");
    const again = await acquireCiSlot({ ...quick(prefix, 1), sleep: async () => { throw new Error("had to wait"); } });
    await again.release();
  });

  it("a holder killed with SIGKILL frees its slot at once", async () => {
    const prefix = newPrefix();
    const holder = spawn(process.execPath, ["--import", "tsx", FIXTURE, prefix, "1", queueFor(prefix)], { stdio: ["pipe", "pipe", "inherit"] });
    try {
      await new Promise<void>((resolve) => holder.stdout.on("data", (c: Buffer) => c.toString().includes("started") && resolve()));
      const w = waiter(prefix, 1);
      await w.waiting;
      const pollsAtKill = w.polls();
      holder.kill("SIGKILL");
      const slot = await w.promise;
      expect(w.polls() - pollsAtKill, "the killed holder's slot is taken within 200 polls").toBeLessThan(200);
      await slot.release();
    } finally {
      holder.kill("SIGKILL");
    }
  }, 30_000);

  it("8 waiters on one held slot leave exactly one session on the server", async () => {
    const prefix = newPrefix();
    const first = await acquireCiSlot(quick(prefix, 1));
    let waiting = 0;
    let done = false;
    const wakers: Array<() => void> = [];
    const waiters = Array.from({ length: 8 }, () =>
      acquireCiSlot({
        prefix,
        queueDir: queueFor(prefix),
        priority: "normal" as const,
        slots: 1,
        log: () => void waiting++,
        sleep: () => (done ? Promise.reject(new Error("test over")) : new Promise<void>((r) => wakers.push(r))),
      }),
    );
    const results = Promise.allSettled(waiters);
    try {
      while (waiting < 8) await sleep(10);
      // Every waiter is parked between polls. A backend that is closing can still show for a moment, so count until it settles.
      let count = await sessions(prefix);
      for (let i = 0; count !== 1 && i < 500; i++) {
        await sleep(10);
        count = await sessions(prefix);
      }
      expect(count).toBe(1);
    } finally {
      done = true;
      await first.release();
      for (const wake of wakers) wake();
      for (const r of await results) if (r.status === "fulfilled") await r.value.release();
    }
  }, 30_000);

  it("every test slot held: a deploy-test lock is still acquired (it never waits on a slot)", async () => {
    const prefix = newPrefix();
    const held = await Promise.all([acquireCiSlot(quick(prefix, 2)), acquireCiSlot(quick(prefix, 2))]);
    const deploy = await acquireLock(`deploy-test-${randomBytes(4).toString("hex")}`);
    await deploy.release();
    await Promise.all(held.map((s) => s.release()));
  });

  it("a terminated slot connection does not fail the run", async () => {
    const prefix = newPrefix();
    const result = await withCiSlot(async () => {
      await admin`select pg_terminate_backend(pid) from pg_stat_activity where application_name like ${`hglock ${prefix}0%`}`;
      await sleep(500);
      return "stage finished";
    }, quick(prefix, 1));
    expect(result).toBe("stage finished");
  });

  // The only thing that can free a held slot under load is the lock's heartbeat, so the test drives that timer itself.
  // Counting a second run's polls instead cost one new Postgres connection per poll, and 100 of them outlasted the test.
  it("a slot held with SLOT_LOCK_OPTS sends no heartbeat over 100 heartbeat intervals and still refuses a second run", async () => {
    const prefix = newPrefix();
    let checks = 0;
    const counted: typeof acquireLock = (name, opts = {}) =>
      acquireLockForTest(name, opts, (lockName, onClose) => {
        const session = pgSession(testingUrl, opts.tag)(lockName, onClose);
        return { ...session, isHeld: () => (checks++, session.isHeld()) };
      });
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    let slot: CiSlot;
    try {
      slot = await acquireCiSlot({ ...quick(prefix, 1), tryAcquire: counted });
      await vi.advanceTimersByTimeAsync(100 * HEARTBEAT_MS);
    } finally {
      vi.useRealTimers();
    }
    expect(checks).toBe(0);
    let second: CiSlot | undefined;
    const w = waiter(prefix, 1);
    const pending = w.promise.then((s) => (second = s));
    await w.waiting;
    await pollsPast(w, 3);
    expect(second).toBeUndefined();
    await slot.release();
    await (await pending).release();
    expect(SLOT_LOCK_OPTS).toEqual({ heartbeatMs: 2 ** 31 - 1 });
  });

  it("three runs, N = 1: one starts, two log that they are waiting, each finish brings the next, all exit 0", async () => {
    const prefix = newPrefix();
    type Run = { child: ChildProcess; out: string; code: Promise<number | null> };
    const runs: Run[] = [1, 2, 3].map(() => {
      const child = spawn(process.execPath, ["--import", "tsx", FIXTURE, prefix, "1", queueFor(prefix)], { stdio: ["pipe", "pipe", "inherit"] });
      const run: Run = { child, out: "", code: new Promise((r) => child.once("exit", (code) => r(code))) };
      child.stdout?.on("data", (c: Buffer) => (run.out += c.toString()));
      return run;
    });
    const until = async (what: string, ok: () => boolean) => {
      for (const deadline = Date.now() + 20_000; !ok(); await sleep(50)) if (Date.now() > deadline) throw new Error(`timed out: ${what}\n${runs.map((r) => r.out).join("---\n")}`);
    };
    const started = () => runs.filter((r) => r.out.includes("started"));
    try {
      await until("one started, two waiting", () => started().length === 1 && runs.filter((r) => r.out.includes("waiting for a CI slot")).length === 2);
      expect(started()).toHaveLength(1);
      for (let finished = 0; finished < 3; finished++) {
        await until(`run ${finished + 1} started`, () => started().filter((r) => !r.out.includes("finished")).length === 1);
        started().find((r) => !r.out.includes("finished"))?.child.stdin?.write("finish\n");
        await until(`run ${finished + 1} finished`, () => runs.filter((r) => r.out.includes("finished")).length === finished + 1);
      }
      expect(await Promise.all(runs.map((r) => r.code))).toEqual([0, 0, 0]);
    } finally {
      for (const r of runs) r.child.kill("SIGKILL");
    }
  }, 60_000);

  it("real processes, N = 1: a later CI_PRIORITY=release run starts before an earlier normal one, but only after the holder finishes", async () => {
    const prefix = newPrefix();
    const queue = queueFor(prefix);
    const out = new Map<string, string>();
    const start = (label: string, priority?: string) => {
      const args = ["--import", "tsx", FIXTURE, prefix, "1", queue, ...(priority ? [priority] : [])];
      const child = spawn(process.execPath, args, { stdio: ["pipe", "pipe", "inherit"] });
      out.set(label, "");
      child.stdout?.on("data", (c: Buffer) => out.set(label, (out.get(label) ?? "") + c.toString()));
      return { child, code: new Promise<number | null>((r) => child.once("exit", (code) => r(code))) };
    };
    const until = async (what: string, ok: () => boolean) => {
      for (const deadline = Date.now() + 20_000; !ok(); await sleep(50)) if (Date.now() > deadline) throw new Error(`timed out: ${what}\n${[...out].join("\n")}`);
    };
    const has = (label: string, text: string) => (out.get(label) ?? "").includes(text);
    // Started one after another and each waited for, so who holds the slot and who arrived first is not a race.
    const holder = start("holder");
    await until("the holder started", () => has("holder", "started"));
    const normal = start("normal");
    await until("the normal run is queued", () => readdirSync(queue).length === 1 && has("normal", "queue position 1 of 1 (normal)"));
    const release = start("release", "release");
    try {
      await until("the release run is queued ahead of it", () => has("release", "queue position 1 of 2 (release)") && has("normal", "queue position 2 of 2 (normal)"));
      expect(has("release", "started") || has("normal", "started")).toBe(false);
      holder.child.stdin?.write("finish\n");
      await until("the release run started", () => has("release", "started"));
      expect(has("normal", "started")).toBe(false);
      release.child.stdin?.write("finish\n");
      await until("the normal run started", () => has("normal", "started"));
      normal.child.stdin?.write("finish\n");
      expect(await Promise.all([holder.code, release.code, normal.code])).toEqual([0, 0, 0]);
      expect(readdirSync(queue)).toEqual([]);
    } finally {
      for (const r of [holder, normal, release]) r.child.kill("SIGKILL");
    }
  }, 60_000);
});
