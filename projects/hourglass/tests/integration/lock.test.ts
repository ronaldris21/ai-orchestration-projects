import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import postgres from "postgres";
import { readEnvFile } from "../../scripts/lib/env";
import { LockBusyError, LockLostError, acquireLock, lockSessionName, withLock } from "../../scripts/lib/lock";

const uniqueName = () => `test-${randomBytes(4).toString("hex")}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("pipeline lock (Postgres advisory lock on the testing server)", () => {
  it("12 concurrent acquirers over 50 trials: never more than one holder at a time", async () => {
    const TRIALS = 50;
    const ACQUIRERS = 12;
    let maxHolders = 0;
    let acquiredTotal = 0;
    for (let trial = 0; trial < TRIALS; trial++) {
      const name = uniqueName();
      let holders = 0;
      let acquired = 0;
      await Promise.all(
        Array.from({ length: ACQUIRERS }, async () => {
          try {
            await withLock(name, async () => {
              holders++;
              acquired++;
              maxHolders = Math.max(maxHolders, holders);
              await sleep(20);
              holders--;
            });
          } catch (err) {
            if (!(err instanceof LockBusyError)) throw err;
          }
        }),
      );
      expect(acquired).toBeGreaterThanOrEqual(1);
      acquiredTotal += acquired;
    }
    console.log(`lock race: ${TRIALS} trials x ${ACQUIRERS} acquirers, ${acquiredTotal} acquisitions, max concurrent holders = ${maxHolders}`);
    expect(maxHolders).toBe(1);
    // CLK-90: 3 s alone, worst 189 s with 8 parallel full integration suites (68 to 189 s over 8 runs), x1.5 headroom.
  }, 285_000);

  it("a busy lock reports who holds it, and is free again after release", async () => {
    const name = uniqueName();
    const lock = await acquireLock(name);
    const err = await acquireLock(name).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LockBusyError);
    expect((err as LockBusyError).holder?.applicationName).toContain(`pid=${process.pid}`);
    await lock.release();
    await (await acquireLock(name)).release();
  });

  it("a tag goes into the holder's session name, so a refused caller can tell holders apart (CLK-233)", async () => {
    const name = uniqueName();
    const lock = await acquireLock(name, { tag: "loop" });
    const err = await acquireLock(name, { tag: "once" }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LockBusyError);
    expect((err as LockBusyError).holder?.applicationName).toBe(lockSessionName(name, "loop"));
    await lock.release();
  });

  it("a holder that is killed with SIGKILL loses the lock: no stale lock is left behind", async () => {
    const name = uniqueName();
    // node --import tsx (not the tsx CLI, which forks a second process): the pid we SIGKILL is the lock holder itself.
    const child = spawn(process.execPath, ["--import", "tsx", join(process.cwd(), "tests/integration/fixtures/hold-lock.ts"), name], {
      stdio: ["ignore", "pipe", "inherit"],
    });
    try {
      await new Promise<void>((resolve, reject) => {
        child.stdout.on("data", (c: Buffer) => c.toString().includes("held") && resolve());
        child.once("exit", (code) => reject(new Error(`holder exited early with ${code}`)));
      });
      await expect(acquireLock(name)).rejects.toBeInstanceOf(LockBusyError);
    } finally {
      child.kill("SIGKILL");
    }
    // The server sees the socket close and releases the session's locks right away; allow a moment.
    let lock;
    for (let i = 0; i < 50 && !lock; i++) {
      lock = await acquireLock(name).catch(() => undefined);
      if (!lock) await sleep(100);
    }
    expect(lock).toBeDefined();
    await lock?.release();
  });

  it("losing the connection stops the holder: signal aborts within 3 s, fn sees LockLostError, withLock rejects, lock is free", async () => {
    const name = uniqueName();
    const admin = postgres(readEnvFile("testing").DATABASE_URL ?? "", { max: 1, onnotice: () => {} });
    try {
      let terminatedAt = 0;
      let abortedAfterMs = -1;
      let fnSaw: unknown;
      const run = withLock(name, async (lock) => {
        await lock.assertHeld(); // held: no throw
        const holder = await admin<{ pid: number }[]>`
          select pid from pg_stat_activity where application_name like ${`hglock ${name} %`}`;
        expect(holder).toHaveLength(1);
        terminatedAt = Date.now();
        await admin`select pg_terminate_backend(${holder[0]!.pid})`;
        await new Promise<void>((resolve) => {
          if (lock.signal.aborted) return resolve();
          lock.signal.addEventListener("abort", () => resolve(), { once: true });
          setTimeout(resolve, 5000);
        });
        abortedAfterMs = lock.signal.aborted ? Date.now() - terminatedAt : -1;
        fnSaw = await lock.assertHeld().then(
          () => "still held?!",
          (e: unknown) => e,
        );
        return "fn finished";
      });
      await expect(run).rejects.toBeInstanceOf(LockLostError);
      // Give fn a moment to record what it saw after withLock has already rejected.
      for (let i = 0; i < 50 && fnSaw === undefined; i++) await sleep(100);
      console.log(`lock lost: signal aborted ${abortedAfterMs}ms after pg_terminate_backend; fn saw ${(fnSaw as Error)?.name}`);
      expect(abortedAfterMs).toBeGreaterThanOrEqual(0);
      expect(abortedAfterMs).toBeLessThan(3000);
      expect(fnSaw).toBeInstanceOf(LockLostError);
      const next = await acquireLock(name);
      await next.release();
    } finally {
      await admin.end();
    }
  });
});
