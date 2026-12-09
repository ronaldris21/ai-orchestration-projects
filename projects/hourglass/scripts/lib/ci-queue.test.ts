import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { acquireCiSlot } from "./ci-slots";
import {
  DEAD_HOST_TICKET_MS,
  joinQueue,
  leaveQueue,
  liveTickets,
  parsePriority,
  parseTicketName,
  queuePosition,
  ticketName,
} from "./ci-queue";
import { LockBusyError, type Lock, type acquireLock } from "./lock";

vi.mock("./cleanup", () => ({ registerCleanup: () => () => {} }));

const newDir = () => mkdtempSync(join(tmpdir(), "ci-queue-test-"));
const entry = { host: "box", branch: "t/x", sha: "abc" } as const;

const env = (alive: number[], now = 1_000) => ({ host: "box", now: () => now, pidAlive: (pid: number) => alive.includes(pid) });

describe("ticket names", () => {
  it("are <class>-<zero-padded ms>-<pid>, and sort by class then time as plain strings", () => {
    expect(ticketName(2, 100, 1234)).toBe("2-000000000000100-1234");
    expect(parseTicketName("2-000000000000100-1234")).toEqual({ name: "2-000000000000100-1234", cls: 2, at: 100, pid: 1234 });
    expect(["2-000000000000050-1", "0-000000000000900-2", "1-000000000000100-3", "2-000000000000049-4"].sort()).toEqual([
      "0-000000000000900-2",
      "1-000000000000100-3",
      "2-000000000000049-4",
      "2-000000000000050-1",
    ]);
  });

  it("rejects names that are not tickets (temp files, strays)", () => {
    for (const bad of [".tmp-1", "README", "3-000000000000100-1", "2-100-1", "2-000000000000100-x", ""]) expect(parseTicketName(bad), bad).toBeNull();
  });
});

describe("parsePriority (CI_PRIORITY)", () => {
  it("unset or empty is normal; release, base-round and normal are accepted", () => {
    expect(parsePriority(undefined)).toBe("normal");
    expect(parsePriority("")).toBe("normal");
    for (const p of ["release", "base-round", "normal"] as const) expect(parsePriority(p)).toBe(p);
  });

  it("anything else is refused with the accepted values named", () => {
    expect(() => parsePriority("urgent")).toThrow(/CI_PRIORITY.*"urgent".*release.*base-round.*normal/);
    expect(() => parsePriority("RELEASE")).toThrow(/CI_PRIORITY/);
  });
});

describe("docs", () => {
  it("operations.md documents CI_PRIORITY, its three values and the queue folder", () => {
    const doc = readFileSync(join(import.meta.dirname, "..", "..", "docs", "operations.md"), "utf8");
    for (const word of ["CI_PRIORITY=release", "CI_PRIORITY=base-round", "queue position", ".state/ci-queue"]) expect(doc, word).toContain(word);
  });
});

describe("the queue directory", () => {
  it("joinQueue writes one file per waiter holding pid, host, branch and sha, and leaves no temp file", () => {
    const dir = newDir();
    const t = joinQueue(dir, { priority: "normal", pid: 7, at: 100, ...entry });
    expect(readdirSync(dir)).toEqual([t.name]);
    expect(JSON.parse(readFileSync(join(dir, t.name), "utf8"))).toEqual({ pid: 7, host: "box", branch: "t/x", sha: "abc" });
  });

  it("two waiters of one process in the same millisecond get two tickets, never one overwritten", () => {
    const dir = newDir();
    const a = joinQueue(dir, { priority: "normal", pid: 7, at: 100, ...entry });
    const b = joinQueue(dir, { priority: "normal", pid: 7, at: 100, ...entry });
    expect(a.name).not.toBe(b.name);
    expect(liveTickets(dir, env([7])).map((t) => t.name)).toEqual([a.name, b.name]);
  });

  it("uses the real process check by default: this process is live, a finished child is not", () => {
    const dir = newDir();
    const done = spawnSync(process.execPath, ["-e", "0"]);
    const t = joinQueue(dir, { priority: "normal", pid: process.pid, at: 1, host: hostname(), branch: "b", sha: "s" });
    joinQueue(dir, { priority: "normal", pid: done.pid, at: 2, host: hostname(), branch: "b", sha: "s" });
    expect(liveTickets(dir, { host: hostname(), now: () => 5 }).map((x) => x.name)).toEqual([t.name]);
  });

  it("the default queue folder is the main checkout's .ai-setup/.state/ci-queue, next to the slot valve", () => {
    const source = readFileSync(join(import.meta.dirname, "ci-slots.ts"), "utf8");
    expect(source).toMatch(/join\(sharedProjectDir\(\), "\.ai-setup", "\.state", "ci-queue"\)/);
  });

  it("creates the directory when it does not exist", () => {
    const dir = join(newDir(), "nested", "ci-queue");
    joinQueue(dir, { priority: "release", pid: 7, at: 100, ...entry });
    expect(existsSync(dir)).toBe(true);
  });

  it("orders live tickets by class, then arrival, then pid", () => {
    const dir = newDir();
    joinQueue(dir, { priority: "normal", pid: 1, at: 100, ...entry });
    joinQueue(dir, { priority: "normal", pid: 2, at: 200, ...entry });
    joinQueue(dir, { priority: "base-round", pid: 3, at: 300, ...entry });
    joinQueue(dir, { priority: "release", pid: 4, at: 400, ...entry });
    joinQueue(dir, { priority: "normal", pid: 5, at: 200, ...entry });
    expect(liveTickets(dir, env([1, 2, 3, 4, 5])).map((t) => t.pid)).toEqual([4, 3, 1, 2, 5]);
  });

  it("drops (and deletes) a ticket whose process is dead, so a dead waiter cannot block the line", () => {
    const dir = newDir();
    const dead = joinQueue(dir, { priority: "release", pid: 9, at: 1, ...entry });
    const live = joinQueue(dir, { priority: "normal", pid: 2, at: 2, ...entry });
    expect(liveTickets(dir, env([2])).map((t) => t.name)).toEqual([live.name]);
    expect(readdirSync(dir)).toEqual([live.name]);
    expect(dead.name).not.toBe(live.name);
  });

  it("keeps a ticket from another host for 24 h (its pid cannot be checked here), then drops it", () => {
    const dir = newDir();
    const other = joinQueue(dir, { priority: "normal", pid: 5, at: 1_000, host: "elsewhere", branch: "b", sha: "s" });
    expect(liveTickets(dir, env([], 1_000 + DEAD_HOST_TICKET_MS - 1)).map((t) => t.name)).toEqual([other.name]);
    expect(liveTickets(dir, env([], 1_000 + DEAD_HOST_TICKET_MS)).map((t) => t.name)).toEqual([]);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("ignores files that are not tickets and an unreadable ticket body counts as the local host", () => {
    const dir = newDir();
    writeFileSync(join(dir, "notes.txt"), "hi");
    writeFileSync(join(dir, ticketName(2, 5, 3)), "{ not json");
    expect(liveTickets(dir, env([3])).map((t) => t.pid)).toEqual([3]);
    expect(liveTickets(dir, env([])).map((t) => t.pid)).toEqual([]);
    expect(existsSync(join(dir, "notes.txt"))).toBe(true);
  });

  it("queuePosition is 1-based among the live tickets, null when the ticket is gone", () => {
    const dir = newDir();
    const a = joinQueue(dir, { priority: "normal", pid: 1, at: 1, ...entry });
    const b = joinQueue(dir, { priority: "normal", pid: 2, at: 2, ...entry });
    const live = liveTickets(dir, env([1, 2]));
    expect(queuePosition(live, a.name)).toEqual({ position: 1, total: 2 });
    expect(queuePosition(live, b.name)).toEqual({ position: 2, total: 2 });
    expect(queuePosition(live, "2-000000000000999-3")).toBeNull();
  });

  it("leaveQueue removes the ticket and is idempotent", () => {
    const dir = newDir();
    const t = joinQueue(dir, { priority: "normal", pid: 1, at: 1, ...entry });
    leaveQueue(dir, t.name);
    leaveQueue(dir, t.name);
    expect(readdirSync(dir)).toEqual([]);
  });
});

const busy = () => new LockBusyError("x", { backendPid: 1, applicationName: "hglock ci-slot-0 pid=42@box", since: "2026-12-07T05:00:00.000Z" });
const fakeLock = (name: string, onRelease: () => void): Lock => ({
  name,
  acquiredAt: 0,
  signal: new AbortController().signal,
  assertHeld: async () => {},
  release: async () => onRelease(),
});
const tick = () => new Promise<void>((r) => setImmediate(r));
const ticks = async (n = 20) => {
  for (let i = 0; i < n; i++) await tick();
};

// One shared slot (N = 1) and a gate per waiter, so each waiter's polls are driven by the test, not by time.
function world() {
  const queueDir = newDir();
  const alive = new Set<number>();
  let held = false;
  const attempts: number[] = [];
  let current = 0;
  const tryAcquire = (async (name: string) => {
    attempts.push(current);
    if (held) throw busy();
    held = true;
    return fakeLock(name, () => void (held = false));
  }) as typeof acquireLock;
  const logs: Record<number, string[]> = {};
  function waiter(pid: number, at: number, priority?: "release" | "base-round" | "normal", sleep: () => Promise<void> = tick) {
    alive.add(pid);
    logs[pid] = [];
    let slot: Awaited<ReturnType<typeof acquireCiSlot>> | undefined;
    const done = acquireCiSlot({
      slots: 1,
      queueDir,
      pid,
      priority: priority ?? "normal",
      now: () => at,
      pidAlive: (p) => alive.has(p),
      info: () => ({ host: "box", branch: `b${pid}`, sha: "s" }),
      tryAcquire: (async (name: string, o: unknown) => {
        current = pid;
        return tryAcquire(name, o as never);
      }) as typeof acquireLock,
      log: (m) => logs[pid]?.push(m),
      backoff: () => 0,
      sleep,
    }).then((s) => (slot = s));
    return { done, got: () => slot, pid };
  }
  return { queueDir, alive, waiter, attempts, logs, isHeld: () => held };
}

describe("acquireCiSlot queue", () => {
  // `CI_PRIORITY=release pnpm pipeline ci` hands the variable to every stage, this file's tests included: a waiter that
  // names no class must still be a normal one, or the documented command goes red.
  beforeEach(() => vi.stubEnv("CI_PRIORITY", "release"));
  afterEach(() => vi.unstubAllEnvs());

  it("first come, first served: with the slot free, the earlier of two waiters gets it even if the later one polls first", async () => {
    const w = world();
    const holder = w.waiter(1, 100);
    await holder.done;
    let openA!: () => void;
    const a = w.waiter(2, 200, "normal", () => new Promise<void>((r) => (openA = r)));
    const b = w.waiter(3, 300);
    await ticks();
    await holder.got()?.release();
    await ticks();
    expect(b.got()).toBeUndefined();
    expect(w.attempts.filter((p) => p === 3)).toHaveLength(0);
    openA();
    await a.done;
    expect(a.got()).toBeDefined();
    expect(b.got()).toBeUndefined();
    await a.got()?.release();
    await b.done;
    expect(b.got()).toBeDefined();
  });

  it("CI_PRIORITY=release (or base-round) jumps ahead of an earlier normal waiter, never ahead of the holder", async () => {
    for (const priority of ["release", "base-round"] as const) {
      const w = world();
      const holder = w.waiter(1, 100);
      await holder.done;
      const normal = w.waiter(2, 200);
      const urgent = w.waiter(3, 300, priority);
      await ticks();
      expect(urgent.got(), "the holder keeps the slot").toBeUndefined();
      expect(w.isHeld()).toBe(true);
      await holder.got()?.release();
      await urgent.done;
      expect(urgent.got()).toBeDefined();
      expect(normal.got()).toBeUndefined();
      await urgent.got()?.release();
      await normal.done;
      expect(normal.got()).toBeDefined();
    }
  });

  it("release beats base-round beats normal when all three wait", async () => {
    const w = world();
    const holder = w.waiter(1, 100);
    await holder.done;
    const order: number[] = [];
    const waiters = [w.waiter(2, 200, "normal"), w.waiter(3, 300, "base-round"), w.waiter(4, 400, "release")];
    for (const x of waiters) void x.done.then(() => order.push(x.pid));
    await ticks();
    await holder.got()?.release();
    for (let i = 0; i < 3; i++) {
      await ticks();
      expect(order).toHaveLength(i + 1);
      await waiters.find((x) => x.pid === order[i])?.got()?.release();
    }
    expect(order).toEqual([4, 3, 2]);
  });

  it("a waiter that dies is dropped from the queue and cannot block the line", async () => {
    const w = world();
    const holder = w.waiter(1, 100);
    await holder.done;
    const doomed = w.waiter(2, 200, "normal", () => new Promise<void>(() => {}));
    const next = w.waiter(3, 300);
    await ticks();
    await holder.got()?.release();
    await ticks();
    expect(next.got(), "blocked behind the live waiter 2").toBeUndefined();
    w.alive.delete(2);
    await next.done;
    expect(next.got()).toBeDefined();
    expect(doomed.got()).toBeUndefined();
  });

  it("a stuck ticket from a live process that never tries blocks the line behind it only", () => {
    const dir = newDir();
    const stuck = joinQueue(dir, { priority: "normal", pid: 2, at: 100, ...entry });
    joinQueue(dir, { priority: "normal", pid: 3, at: 200, ...entry });
    const live = liveTickets(dir, env([2, 3]));
    expect(live[0]?.name).toBe(stuck.name);
    expect(queuePosition(live, ticketName(2, 200, 3))).toEqual({ position: 2, total: 2 });
  });

  it("removes its ticket once it holds the slot, and when it gives up", async () => {
    const w = world();
    const holder = w.waiter(1, 100);
    await holder.done;
    expect(readdirSync(w.queueDir)).toEqual([]);
    const failing = acquireCiSlot({
      slots: 1,
      queueDir: w.queueDir,
      pid: 5,
      pidAlive: () => true,
      info: () => ({ host: "box", branch: "b", sha: "s" }),
      tryAcquire: (async () => {
        throw new Error("connect ECONNREFUSED");
      }) as typeof acquireLock,
      log: () => {},
      sleep: async () => {},
    });
    await expect(failing).rejects.toThrow(/could not take a CI slot/);
    expect(readdirSync(w.queueDir)).toEqual([]);
  });

  it("prints its queue position and class while it waits, and names the holder when all slots are busy", async () => {
    const w = world();
    const holder = w.waiter(1, 100);
    await holder.done;
    w.waiter(2, 200);
    w.waiter(3, 300, "base-round");
    w.waiter(4, 400);
    await ticks();
    expect(w.logs[4]?.join("\n")).toMatch(/waiting for a CI slot.*queue position 3 of 3 \(normal\).*next ahead: pid 2 \(b2\)/);
    expect(w.logs[3]?.join("\n")).toMatch(/waiting for a CI slot.*queue position 1 of 2 \(base-round\).*pid=42@box/);
    expect(w.logs[4]).toHaveLength(1);
  });

  it("prints again at once when its position changes, not only every 60 s", async () => {
    const w = world();
    const holder = w.waiter(1, 100);
    await holder.done;
    w.waiter(2, 200, "normal", () => new Promise<void>(() => {}));
    w.waiter(3, 300);
    await ticks();
    expect(w.logs[3]).toHaveLength(1);
    w.alive.delete(2);
    await ticks();
    expect(w.logs[3]).toHaveLength(2);
    expect(w.logs[3]?.[1]).toMatch(/queue position 1 of 1 \(normal\)/);
  });

  it("re-creates its ticket, keeping its place, when the file disappears while it waits", async () => {
    const w = world();
    const holder = w.waiter(1, 100);
    await holder.done;
    const a = w.waiter(2, 200);
    const b = w.waiter(3, 300);
    await ticks();
    for (const f of readdirSync(w.queueDir)) rmSync(join(w.queueDir, f));
    await ticks();
    expect(readdirSync(w.queueDir).sort()).toEqual([ticketName(2, 200, 2), ticketName(2, 300, 3)]);
    await holder.got()?.release();
    await a.done;
    expect(a.got()).toBeDefined();
    expect(b.got()).toBeUndefined();
  });

  it("reads CI_PRIORITY from the environment and refuses an unknown value before it queues", async () => {
    const queueDir = newDir();
    vi.stubEnv("CI_PRIORITY", "urgent");
    await expect(acquireCiSlot({ slots: 1, queueDir, log: () => {}, tryAcquire: (async () => fakeLock("x", () => {})) as typeof acquireLock })).rejects.toThrow(/CI_PRIORITY/);
    expect(existsSync(queueDir) ? readdirSync(queueDir) : []).toEqual([]);
    vi.stubEnv("CI_PRIORITY", "release");
    const slot = await acquireCiSlot({ slots: 1, queueDir, log: () => {}, tryAcquire: (async () => fakeLock("x", () => {})) as typeof acquireLock });
    expect(slot.index).toBe(0);
  });
});
