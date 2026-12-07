import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import postgres from "postgres";
import { afterAll, describe, expect, it } from "vitest";
import { type CiSlot, SLOT_LOCK_OPTS, acquireCiSlot, withCiSlot } from "../../scripts/lib/ci-slots";
import { readEnvFile } from "../../scripts/lib/env";
import { acquireLock } from "../../scripts/lib/lock";

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
// A unique prefix per test: a real `ci-slot-<k>` held by a running pipeline is never touched.
const newPrefix = () => `ci-slot-test-${randomBytes(4).toString("hex")}-`;
const quick = (prefix: string, slots: number) => ({ prefix, slots, log: () => {}, backoff: () => 50 });
const FIXTURE = join(import.meta.dirname, "fixtures", "ci-slot-run.ts");

const admin = postgres(readEnvFile("testing").DATABASE_URL ?? "", { max: 1, onnotice: () => {} });
afterAll(() => admin.end({ timeout: 1 }));
const sessions = async (prefix: string) => {
  const [row] = await admin<{ n: number }[]>`select count(*)::int as n from pg_stat_activity where application_name like ${`hglock ${prefix}%`}`;
  return row?.n ?? 0;
};

async function settled(promise: Promise<unknown>, ms: number): Promise<boolean> {
  return Promise.race([promise.then(() => true), sleep(ms).then(() => false)]);
}

describe("CI slots: N machine-wide advisory locks on the testing server", () => {
  it("N = 1: the second run waits until the first releases", async () => {
    const prefix = newPrefix();
    const first = await acquireCiSlot(quick(prefix, 1));
    let second: CiSlot | undefined;
    const pending = acquireCiSlot(quick(prefix, 1)).then((s) => (second = s));
    await sleep(500);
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
    const pending = acquireCiSlot(quick(prefix, 2)).then((s) => (third = s));
    await sleep(500);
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

  it("a holder killed with SIGKILL frees its slot within 5 s", async () => {
    const prefix = newPrefix();
    const holder = spawn(process.execPath, ["--import", "tsx", FIXTURE, prefix, "1"], { stdio: ["pipe", "pipe", "inherit"] });
    try {
      await new Promise<void>((resolve) => holder.stdout.on("data", (c: Buffer) => c.toString().includes("started") && resolve()));
      const waiter = acquireCiSlot(quick(prefix, 1));
      expect(await settled(waiter, 400)).toBe(false);
      const killedAt = Date.now();
      holder.kill("SIGKILL");
      const slot = await waiter;
      expect(Date.now() - killedAt).toBeLessThan(5000);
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
        slots: 1,
        log: () => void waiting++,
        sleep: () => (done ? Promise.reject(new Error("test over")) : new Promise<void>((r) => wakers.push(r))),
      }),
    );
    const results = Promise.allSettled(waiters);
    try {
      while (waiting < 8) await sleep(25);
      const until = Date.now() + 2000;
      while ((await sessions(prefix)) !== 1) {
        if (Date.now() > until) throw new Error(`still ${await sessions(prefix)} sessions`);
        await sleep(25);
      }
      for (let i = 0; i < 20; i++) {
        expect(await sessions(prefix)).toBe(1);
        await sleep(50);
      }
    } finally {
      done = true;
      await first.release();
      for (const wake of wakers) wake();
      for (const r of await results) if (r.status === "fulfilled") await r.value.release();
    }
  }, 30_000);

  it("every test slot held: a deploy-test lock is acquired at once", async () => {
    const prefix = newPrefix();
    const held = await Promise.all([acquireCiSlot(quick(prefix, 2)), acquireCiSlot(quick(prefix, 2))]);
    const t0 = Date.now();
    const deploy = await acquireLock(`deploy-test-${randomBytes(4).toString("hex")}`);
    expect(Date.now() - t0).toBeLessThan(2000);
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

  it("a slow lock check never frees a slot: SLOT_LOCK_OPTS runs no check, a forced-slow check does", async () => {
    const prefix = newPrefix();
    const slot = await acquireCiSlot(quick(prefix, 1));
    expect(await settled(acquireCiSlot(quick(prefix, 1)), 3000)).toBe(false);
    await slot.release();

    const name = `${prefix}control`;
    const slowCheck = await acquireLock(name, { heartbeatMs: 50, checkTimeoutMs: 1 });
    let freed = false;
    for (const until = Date.now() + 10_000; !freed && Date.now() < until; await sleep(100)) {
      freed = await acquireLock(name).then((l) => l.release().then(() => true), () => false);
    }
    expect(freed, "the forced-slow check lost the lock, so the control case frees it").toBe(true);
    await slowCheck.release();
    expect(SLOT_LOCK_OPTS).toEqual({ heartbeatMs: 2 ** 31 - 1 });
  }, 30_000);

  it("three runs, N = 1: one starts, two log that they are waiting, each finish brings the next, all exit 0", async () => {
    const prefix = newPrefix();
    type Run = { child: ChildProcess; out: string; code: Promise<number | null> };
    const runs: Run[] = [1, 2, 3].map(() => {
      const child = spawn(process.execPath, ["--import", "tsx", FIXTURE, prefix, "1"], { stdio: ["pipe", "pipe", "inherit"] });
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
      await sleep(1000);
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
});
