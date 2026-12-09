import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readEnvFile } from "../../scripts/lib/env";
import { type Lock, LockBusyError, LockLostError, acquireLock } from "../../scripts/lib/lock";
import { type StallProxy, startStallProxy } from "./helpers/stall-proxy";

const uniqueName = () => `test-${randomBytes(4).toString("hex")}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const databaseUrl = () => readEnvFile("testing").DATABASE_URL ?? "";

let proxy: StallProxy | undefined;
const locks: Lock[] = [];

async function viaProxy(name: string, opts: { heartbeatMs?: number; checkBudgetMs?: number } = {}): Promise<{ lock: Lock; proxy: StallProxy }> {
  const url = new URL(databaseUrl());
  proxy = await startStallProxy({ host: url.hostname, port: Number(url.port) });
  const lock = await acquireLock(name, { url: proxy.urlFor(databaseUrl()), ...opts });
  locks.push(lock);
  return { lock, proxy };
}

async function acquireWithin(name: string, ms: number): Promise<Lock | undefined> {
  const end = Date.now() + ms;
  for (;;) {
    const lock = await acquireLock(name).catch(() => undefined);
    if (lock || Date.now() > end) return lock;
    await sleep(100);
  }
}

afterEach(async () => {
  while (locks.length) await locks.pop()?.release();
  await proxy?.close();
  proxy = undefined;
});

describe("a stalled lock connection (real postgres.js and Postgres, through a stall proxy)", () => {
  it("I1: answers that take 2.5 s do not lose the lock", async () => {
    const { lock, proxy } = await viaProxy(uniqueName(), { heartbeatMs: 500 });
    const slow = vi.spyOn(console, "error").mockImplementation(() => {});
    proxy.set({ delayMs: 2500 });
    await vi.waitFor(() => expect(slow.mock.calls.filter(([m]) => String(m).includes("has no answer after")).length).toBeGreaterThanOrEqual(2), { timeout: 15_000, interval: 100 });
    slow.mockRestore();
    expect(lock.signal.aborted).toBe(false);
    proxy.set("pass");
    await expect(lock.assertHeld()).resolves.toBeUndefined();
    expect(lock.signal.aborted).toBe(false);
  }, 20_000);

  it("I4: at a checkpoint, answers slower than a quarter of the budget never count as fresh", async () => {
    const { lock, proxy } = await viaProxy(uniqueName(), { heartbeatMs: 1_000_000, checkBudgetMs: 3000 });
    proxy.set({ delayMs: 1000 });
    const started = Date.now();
    const err = await lock.assertHeld().then(() => undefined, (e: unknown) => e);
    const took = Date.now() - started;
    expect(err).toBeInstanceOf(LockLostError);
    expect((err as LockLostError).kind).toBe("timeout-exhausted");
    expect((err as LockLostError).message).toContain("fresher than 750ms");
    expect(took).toBeGreaterThanOrEqual(2900);
  }, 20_000);

  it("I2: an answer that never comes loses the lock at the bound, and the server frees it", async () => {
    const name = uniqueName();
    const { lock, proxy } = await viaProxy(name, { heartbeatMs: 1_000_000, checkBudgetMs: 3000 });
    proxy.set("blackhole");
    const started = Date.now();
    const err = await lock.assertHeld().then(() => undefined, (e: unknown) => e);
    const took = Date.now() - started;
    expect((err as LockLostError).kind).toBe("timeout-exhausted");
    expect(took).toBeGreaterThanOrEqual(2900);
    expect(lock.signal.aborted).toBe(true);
    const direct = await acquireWithin(name, 3000);
    expect(direct).toBeDefined();
    await direct?.release();
  }, 20_000);

  it("I3: a holder killed while a check is unknown still holds the lock until it dies, then frees it", async () => {
    const name = uniqueName();
    const url = new URL(databaseUrl());
    const stall = await startStallProxy({ host: url.hostname, port: Number(url.port) });
    proxy = stall;
    const child = spawn(process.execPath, ["--import", "tsx", join(process.cwd(), "tests/integration/fixtures/hold-lock-via.ts"), name], {
      stdio: ["ignore", "pipe", "inherit"],
      env: { ...process.env, LOCK_URL: stall.urlFor(databaseUrl()), LOCK_HEARTBEAT_MS: "200" },
    });
    try {
      await new Promise<void>((resolve, reject) => {
        child.stdout.on("data", (c: Buffer) => c.toString().includes("held") && resolve());
        child.once("exit", (code) => reject(new Error(`holder exited early with ${code}`)));
      });
      stall.set("blackhole");
      await sleep(500);
      await expect(acquireLock(name)).rejects.toBeInstanceOf(LockBusyError);
    } finally {
      child.kill("SIGKILL");
    }
    const lock = await acquireWithin(name, 3000);
    expect(lock).toBeDefined();
    await lock?.release();
  }, 20_000);
});
