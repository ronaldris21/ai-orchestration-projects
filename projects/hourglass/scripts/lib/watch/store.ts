// The two files of the watch: what it knows (watch.json) and who is running (watch.lock). Neither holds log text.
import { randomUUID } from "node:crypto";
import { chmodSync, linkSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { TopicState, WatchState } from "./types";

const STATE = "watch.json";
const LOCK = "watch.lock";
/** A lock this old is taken over, whoever holds it. */
const LOCK_LIMIT_MS = 5 * 60_000;

export const emptyState = (): WatchState => ({ v: 1, lastPassAt: null, seen: [], readAt: {}, topics: {} });

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isTime = (v: unknown) => typeof v === "string" && !Number.isNaN(Date.parse(v));
const isTimeOrNull = (v: unknown) => v === null || isTime(v);
const isSeverity = (v: unknown) => v === "look" || v === "bad";

function isTopic(v: unknown): v is TopicState {
  if (!isRecord(v)) return false;
  const times = [v.firstSeenAt, v.quietSince, v.openedAt, v.toldAt, v.closedAt];
  return (
    typeof v.open === "boolean" &&
    isSeverity(v.severity) &&
    (v.toldSeverity === null || isSeverity(v.toldSeverity)) &&
    (v.tell === null || ["opened", "worse", "still", "clear"].includes(v.tell as string)) &&
    times.every(isTimeOrNull) &&
    Array.isArray(v.facts) &&
    v.facts.every((f) => isRecord(f) && typeof f.code === "string" && (f.n === undefined || typeof f.n === "number"))
  );
}

const isState = (v: unknown): v is WatchState =>
  isRecord(v) &&
  v.v === 1 &&
  isTimeOrNull(v.lastPassAt) &&
  Array.isArray(v.seen) &&
  v.seen.every((s) => typeof s === "string") &&
  isRecord(v.readAt) &&
  Object.values(v.readAt).every(isTime) &&
  isRecord(v.topics) &&
  Object.values(v.topics).every(isTopic);

/** null: there is none yet. "unreadable": there is one and it can't be used. */
export function readState(dir: string): WatchState | "unreadable" | null {
  try {
    const state: unknown = JSON.parse(readFileSync(join(dir, STATE), "utf8"));
    return isState(state) ? state : "unreadable";
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "ENOENT" ? null : "unreadable";
  }
}

/** Written beside the file and renamed over it, so a pass that dies leaves the old one. */
export function saveState(dir: string, state: WatchState): void {
  mkdirSync(dir, { recursive: true });
  const beside = join(dir, `${STATE}.${process.pid}.tmp`);
  try {
    writeFileSync(beside, JSON.stringify(state), { mode: 0o600 });
    chmodSync(beside, 0o600);
    renameSync(beside, join(dir, STATE));
  } catch (err) {
    rmSync(beside, { force: true });
    throw err;
  }
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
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

function abandoned(path: string, held: string, now: Date): boolean {
  try {
    const { pid, at } = JSON.parse(held) as { pid?: unknown; at?: unknown };
    if (Number.isInteger(pid) && (pid as number) > 0 && isTime(at))
      return !alive(pid as number) || now.getTime() - Date.parse(at as string) > LOCK_LIMIT_MS;
  } catch {
    // Half written, or not ours: only its age can tell.
  }
  try {
    return now.getTime() - statSync(path).mtimeMs > LOCK_LIMIT_MS;
  } catch {
    return true;
  }
}

/** Renames the old lock away before it is removed; a newer one caught by mistake is put back. */
function setAside(path: string, held: string): void {
  const aside = `${path}.${process.pid}`;
  try {
    renameSync(path, aside);
    if (readText(aside) !== held) linkSync(aside, path);
  } catch {
    // Somebody else was first: the next try reads what is there now.
  }
  rmSync(aside, { force: true });
}

/**
 * null: another pass is running. Otherwise the function that gives the lock back. When the lock can't be written at all
 * (a full disk), the pass runs without it: that is a fault it has to be able to tell.
 */
export function takeLock(dir: string, now: Date): (() => void) | null {
  const path = join(dir, LOCK);
  const mine = JSON.stringify({ pid: process.pid, at: now.toISOString(), id: randomUUID() });
  try {
    mkdirSync(dir, { recursive: true });
  } catch {
    return () => {};
  }
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      writeFileSync(path, mine, { flag: "wx", mode: 0o600 });
      return () => {
        if (readText(path) === mine) rmSync(path, { force: true });
      };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") {
        const left = readText(path);
        if (left !== null && mine.startsWith(left)) rmSync(path, { force: true });
        return () => {};
      }
    }
    const held = readText(path);
    if (held === null) continue;
    if (!abandoned(path, held, now)) return null;
    setAside(path, held);
  }
  return null;
}
