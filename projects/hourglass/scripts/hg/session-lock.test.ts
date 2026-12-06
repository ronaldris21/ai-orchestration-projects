import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it } from "vitest";
import { withSessionLock } from "./session-lock";

const execFileAsync = promisify(execFile);

/** The pid of a process that has already exited. */
function deadPid(): number {
  const child = spawnSync(process.execPath, ["-e", "0"]);
  return child.pid ?? 999_999;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("withSessionLock", () => {
  it("runs concurrent calls on one session one at a time, in full", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hg-lock-"));
    const events: string[] = [];
    const call = (id: string) =>
      withSessionLock(
        "hg-agent.default",
        async () => {
          events.push(`start ${id}`);
          await sleep(80);
          events.push(`end ${id}`);
          return id;
        },
        { dir },
      );
    const results = await Promise.all(["a", "b", "c"].map(call));
    expect(results).toEqual(["a", "b", "c"]);
    for (let i = 0; i < events.length; i += 2) {
      expect(events[i].replace("start", "end")).toBe(events[i + 1]);
    }
    expect(existsSync(join(dir, "hg-agent.default.lock"))).toBe(false);
  });

  it("lets different sessions run at the same time", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hg-lock-"));
    let running = 0;
    let peak = 0;
    const call = (name: string) =>
      withSessionLock(
        name,
        async () => {
          peak = Math.max(peak, ++running);
          await sleep(80);
          running--;
        },
        { dir },
      );
    await Promise.all([call("hg-agent.default"), call("hg-agent.b")]);
    expect(peak).toBe(2);
  });

  it("gives up with session busy after the wait", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hg-lock-"));
    const holder = withSessionLock("hg-x.default", () => sleep(300), { dir });
    await sleep(20);
    const waiter = await withSessionLock("hg-x.default", async () => "ran", { dir, waitMs: 100 });
    expect(waiter).toMatchObject({ ok: false, error: expect.stringMatching(/^session busy/) });
    await holder;
  });

  it("releases the lock when the call throws", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hg-lock-"));
    await expect(withSessionLock("hg-y.default", async () => Promise.reject(new Error("boom")), { dir })).rejects.toThrow("boom");
    expect(await withSessionLock("hg-y.default", async () => "again", { dir, waitMs: 100 })).toBe("again");
  });
});

describe("withSessionLock: stale locks", () => {
  it("takes over a lock left by a dead pid", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hg-lock-"));
    writeFileSync(join(dir, "r.default.lock"), JSON.stringify({ pid: deadPid() }));
    expect(await withSessionLock("r.default", async () => "ran", { dir, waitMs: 2000 })).toBe("ran");
  });

  it("takes over an unreadable lock once it is older than 5 s, not before", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hg-lock-"));
    const path = join(dir, "r.default.lock");
    writeFileSync(path, "");
    expect(await withSessionLock("r.default", async () => "ran", { dir, waitMs: 300 })).toMatchObject({ ok: false, error: expect.stringMatching(/^session busy/) });
    const old = new Date(Date.now() - 10_000);
    utimesSync(path, old, old);
    expect(await withSessionLock("r.default", async () => "ran", { dir, waitMs: 2000 })).toBe("ran");
  });

  it("never lets two processes hold one session, even when they race to take over a dead lock", async () => {
    const dir = mkdtempSync(join(tmpdir(), "hg-lock-"));
    const log = join(dir, "events.log");
    const lockModule = join(import.meta.dirname, "session-lock.ts");
    const child = `
      import { appendFileSync } from "node:fs";
      const { withSessionLock } = await import(${JSON.stringify(lockModule)});
      await withSessionLock("race.default", async () => {
        appendFileSync(${JSON.stringify(log)}, "start " + process.pid + "\\n");
        await new Promise((r) => setTimeout(r, 40));
        appendFileSync(${JSON.stringify(log)}, "end " + process.pid + "\\n");
      }, { dir: ${JSON.stringify(dir)}, waitMs: 30000 });`;
    for (let round = 0; round < 3; round++) {
      writeFileSync(join(dir, "race.default.lock"), JSON.stringify({ pid: deadPid() }));
      await Promise.all(Array.from({ length: 8 }, () => execFileAsync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", child])));
    }
    const events = readFileSync(log, "utf8").trim().split("\n");
    expect(events).toHaveLength(48);
    for (let i = 0; i < events.length; i += 2) expect(events[i + 1]).toBe(events[i].replace("start", "end"));
  }, 60_000);
});
