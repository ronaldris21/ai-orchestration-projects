import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { emptyState, readState, saveState, takeLock } from "./store";

let root: string;
beforeEach(() => void (root = mkdtempSync(join(tmpdir(), "watch-store-"))));
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("state", () => {
  const state = {
    ...emptyState(),
    lastPassAt: "2027-01-01T00:00:00.000Z",
    seen: ["a/b"],
    readAt: { "a/log": "2027-01-01T00:00:00.000Z" },
  };

  it("is null when there is none, and comes back as saved, readable by its owner only", () => {
    const dir = join(root, "new");
    expect(readState(dir)).toBeNull();
    saveState(dir, state);
    expect(readState(dir)).toEqual(state);
    expect(statSync(join(dir, "watch.json")).mode & 0o777).toBe(0o600);
    expect(readdirSync(dir)).toEqual(["watch.json"]);
  });

  it.each([
    ["no JSON", "{"],
    ["another shape", "[]"],
    ["another version", JSON.stringify({ ...state, v: 2 })],
    ["a time that is none", JSON.stringify({ ...state, lastPassAt: "soon" })],
    ["a broken topic", JSON.stringify({ ...state, topics: { a: { open: "yes" } } })],
  ])("is unreadable with %s", (_name, text) => {
    writeFileSync(join(root, "watch.json"), text);
    expect(readState(root)).toBe("unreadable");
  });
});

describe("lock", () => {
  const now = new Date();
  const path = () => join(root, "watch.lock");
  const held = (pid: number, at: Date) => writeFileSync(path(), JSON.stringify({ pid, at: at.toISOString() }));
  const DEAD = 2_147_483_646;
  const minutesAgo = (n: number) => new Date(now.getTime() - n * 60_000);

  it("is held by one at a time and given back", () => {
    const release = takeLock(root, now)!;
    expect(takeLock(root, now)).toBeNull();
    release();
    expect(readdirSync(root)).toEqual([]);
    expect(takeLock(root, now)).not.toBeNull();
  });

  it.each([
    ["a dead process", () => held(DEAD, now)],
    ["a live process, 6 minutes ago", () => held(process.pid, minutesAgo(6))],
    ["nothing readable, 6 minutes ago", () => {
      writeFileSync(path(), "");
      utimesSync(path(), minutesAgo(6), minutesAgo(6));
    }],
  ])("is taken over from %s", (_name, plant) => {
    plant();
    const release = takeLock(root, now);
    expect(release).not.toBeNull();
    expect(JSON.parse(readFileSync(path(), "utf8"))).toMatchObject({ pid: process.pid, at: now.toISOString() });
    expect(readdirSync(root)).toEqual(["watch.lock"]);
  });

  it.each([
    ["a live process, 4 minutes ago", () => held(process.pid, minutesAgo(4))],
    ["a lock still being written", () => writeFileSync(path(), "")],
  ])("is left with %s", (_name, plant) => {
    plant();
    expect(takeLock(root, now)).toBeNull();
  });

  it("does not remove the lock of the pass that took over", () => {
    const release = takeLock(root, now)!;
    held(process.pid, now);
    release();
    expect(readdirSync(root)).toEqual(["watch.lock"]);
  });

  it("lets the pass run when no lock can be written", () => {
    const file = join(root, "a-file");
    writeFileSync(file, "");
    expect(takeLock(join(file, "state"), now)).not.toBeNull();
  });
});
