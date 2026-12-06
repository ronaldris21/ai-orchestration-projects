// Cross-process lock for pipeline operations that touch shared state (the testing-server sweep now; CLK-2's deploy).
// The lock is a file created with O_EXCL ('wx'), so exactly one process can create it. It holds the owner's pid and
// start time. A lock whose pid is no longer alive is stale and gets taken over.
import { execFileSync } from "node:child_process";
import { mkdirSync, openSync, readFileSync, rmSync, writeSync, closeSync } from "node:fs";
import { dirname, join } from "node:path";
import { PROJECT_ROOT } from "./env";

export type LockInfo = { pid: number; startedAt: string; command: string };
export type Lock = { path: string; release: () => void };

export class LockBusyError extends Error {
  constructor(
    readonly path: string,
    readonly holder: LockInfo,
  ) {
    super(`lock ${path} is held by pid ${holder.pid} since ${holder.startedAt} (${holder.command})`);
  }
}

/** Locks live in the main checkout's gitignored .ai-setup/.state/locks, so every worktree sees the same ones. */
export function defaultLockDir(): string {
  try {
    const common = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
      cwd: PROJECT_ROOT,
      stdio: ["ignore", "pipe", "ignore"],
    })
      .toString()
      .trim();
    return join(dirname(common), "projects", "clockify", ".ai-setup", ".state", "locks");
  } catch {
    return join(PROJECT_ROOT, ".ai-setup", ".state", "locks");
  }
}

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: the process exists but belongs to someone else.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function readHolder(path: string): LockInfo | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as LockInfo;
  } catch {
    return null; // vanished, or half-written by a holder that is still creating it
  }
}

/** Takes the named lock or throws LockBusyError. Stale locks (dead pid) are removed and retried once. */
export function acquireLock(name: string, opts: { dir?: string; command?: string } = {}): Lock {
  const dir = opts.dir ?? defaultLockDir();
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${name}.lock`);
  const info: LockInfo = { pid: process.pid, startedAt: new Date().toISOString(), command: opts.command ?? process.argv.slice(1).join(" ") };

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(path, "wx");
      writeSync(fd, JSON.stringify(info));
      closeSync(fd);
      let released = false;
      return {
        path,
        release: () => {
          if (released) return;
          released = true;
          if (readHolder(path)?.pid === process.pid) rmSync(path, { force: true });
        },
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      const holder = readHolder(path);
      if (holder && pidAlive(holder.pid)) throw new LockBusyError(path, holder);
      if (!holder) throw new LockBusyError(path, { pid: -1, startedAt: "unknown", command: "unreadable lock file" });
      rmSync(path, { force: true }); // stale: its owner is dead
    }
  }
  throw new LockBusyError(path, readHolder(path) ?? { pid: -1, startedAt: "unknown", command: "unknown" });
}

/** Runs `fn` while holding the named lock; always releases it. */
export async function withLock<T>(name: string, fn: () => Promise<T>, opts?: { dir?: string; command?: string }): Promise<T> {
  const lock = acquireLock(name, opts);
  try {
    return await fn();
  } finally {
    lock.release();
  }
}
