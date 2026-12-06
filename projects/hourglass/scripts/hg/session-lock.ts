import { closeSync, mkdirSync, openSync, readFileSync, rmSync, statSync, writeSync } from "node:fs";
import { join } from "node:path";
import { PROJECT_ROOT } from "../lib/env";
import { type StepResult, fail } from "./output";

export const LOCK_DIR = join(PROJECT_ROOT, ".ai-setup", "runs", "hg");

const UNREADABLE_STALE_MS = 5000;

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

function ageMs(path: string): number {
  try {
    return Date.now() - statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

/** A lock whose pid is dead, or that has been unreadable for a while (its holder crashed while writing it). */
function isStale(path: string): boolean {
  const pid = holderPid(path);
  return pid === null ? ageMs(path) > UNREADABLE_STALE_MS : !alive(pid);
}

/**
 * Removes a stale lock under a second O_EXCL "takeover" lock, re-checking staleness while holding it, so two
 * contenders that both saw the same dead lock can't delete a lock a third one has just taken.
 */
function takeOverStale(path: string) {
  const takeover = `${path}.takeover`;
  if (ageMs(takeover) > UNREADABLE_STALE_MS) rmSync(takeover, { force: true });
  let fd: number;
  try {
    fd = openSync(takeover, "wx", 0o600);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") return;
    throw err;
  }
  try {
    if (isStale(path)) rmSync(path, { force: true });
  } finally {
    closeSync(fd);
    rmSync(takeover, { force: true });
  }
}

/** Creates the lock file with O_EXCL, or returns the pid holding it. */
function tryLock(path: string): { ok: true } | { ok: false; pid: number | null } {
  try {
    const fd = openSync(path, "wx", 0o600);
    writeSync(fd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
    closeSync(fd);
    return { ok: true };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    if (isStale(path)) takeOverStale(path);
    return { ok: false, pid: holderPid(path) };
  }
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
