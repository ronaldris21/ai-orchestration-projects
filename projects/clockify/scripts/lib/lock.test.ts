import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LockBusyError, acquireLock, withLock } from "./lock";

const freshDir = () => mkdtempSync(join(tmpdir(), "hg-lock-"));

/** A pid that certainly isn't running: a child that has already exited. */
function deadPid(): number {
  const child = spawnSync(process.execPath, ["-e", "process.stdout.write(String(process.pid))"]);
  return Number(child.stdout.toString());
}

describe("acquireLock", () => {
  it("writes pid and start time, and a second acquire fails while it is held", () => {
    const dir = freshDir();
    const lock = acquireLock("deploy", { dir, command: "test" });
    const info = JSON.parse(readFileSync(lock.path, "utf8"));
    expect(info.pid).toBe(process.pid);
    expect(Date.parse(info.startedAt)).not.toBeNaN();
    expect(() => acquireLock("deploy", { dir })).toThrow(LockBusyError);
    lock.release();
    expect(existsSync(lock.path)).toBe(false);
    acquireLock("deploy", { dir }).release();
  });

  it("takes over a stale lock whose pid is dead", () => {
    const dir = freshDir();
    const path = join(dir, "deploy.lock");
    writeFileSync(path, JSON.stringify({ pid: deadPid(), startedAt: "2026-01-01T00:00:00Z", command: "crashed" }));
    const lock = acquireLock("deploy", { dir });
    expect(JSON.parse(readFileSync(path, "utf8")).pid).toBe(process.pid);
    lock.release();
  });

  it("release never deletes a lock someone else now holds", () => {
    const dir = freshDir();
    const lock = acquireLock("deploy", { dir });
    writeFileSync(lock.path, JSON.stringify({ pid: process.ppid, startedAt: "x", command: "other" }));
    lock.release();
    expect(existsSync(lock.path)).toBe(true);
  });

  it("withLock releases even when the work throws", async () => {
    const dir = freshDir();
    await expect(withLock("sweep", async () => Promise.reject(new Error("boom")), { dir })).rejects.toThrow("boom");
    expect(existsSync(join(dir, "sweep.lock"))).toBe(false);
  });
});
