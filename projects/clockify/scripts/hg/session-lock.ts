import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT } from "../lib/env";
import { type StepResult, fail } from "./output";

export const LOCK_DIR = join(PROJECT_ROOT, ".ai-setup", "runs", "hg");

function holderPid(path: string): number | null {
  try {
    return Number(JSON.parse(readFileSync(path, "utf8")).pid) || null;
  } catch {
    return null;
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Creates the lock file with O_EXCL, or returns the pid holding it. A lock whose pid is dead is removed and retried. */
function tryLock(path: string): { ok: true } | { ok: false; pid: number | null } {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(path, "wx", 0o600);
      writeSync(fd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
      closeSync(fd);
      return { ok: true };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      const pid = holderPid(path);
      if (pid === null || alive(pid)) return { ok: false, pid };
      rmSync(path, { force: true });
    }
  }
  return { ok: false, pid: holderPid(path) };
}

/**
 * Runs `fn` while holding an O_EXCL lock file for one run and session, waiting up to `waitMs` for another holder, so
 * two hg calls never load the same session file and overwrite each other's save.
 */
export async function withSessionLock<T>(name: string, fn: () => Promise<T>, opts: { waitMs?: number; dir?: string } = {}): Promise<T | StepResult> {
  const waitMs = opts.waitMs ?? 60_000;
  const dir = opts.dir ?? LOCK_DIR;
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `${name}.lock`);
  const deadline = Date.now() + waitMs;
  for (;;) {
    const got = tryLock(path);
    if (got.ok) {
      try {
        return await fn();
      } finally {
        if (holderPid(path) === process.pid) rmSync(path, { force: true });
      }
    }
    if (Date.now() > deadline) return fail(`session busy: another hg call has held ${name} for over ${waitMs / 1000}s (pid ${got.pid ?? "unknown"})`);
    await new Promise((r) => setTimeout(r, 50 + Math.random() * 100));
  }
}
