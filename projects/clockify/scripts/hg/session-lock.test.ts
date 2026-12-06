import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { withSessionLock } from "./session-lock";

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
