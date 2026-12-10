import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CdLiveRun } from "./plan";
import { clearLiveRun, LIVE_FILE, readLiveRun, writeLiveRun } from "./run";

let dir: string;
beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "cd-live-"))));
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const run = (over: Partial<CdLiveRun> = {}): CdLiveRun => ({ pid: process.pid, host: "this-host", mode: "loop", targets: ["development"], startedAt: "2026-12-10T03:00:00.000Z", ...over });
const alive = () => true;

describe("cd-live.json", () => {
  it("is written whole (no temp file left behind) and read back for a live pid on this host", () => {
    writeLiveRun(dir, run());
    expect(readdirSync(dir)).toEqual([LIVE_FILE]);
    expect(readLiveRun(dir, { host: "this-host", alive })).toEqual(run());
  });

  it("is removed on exit by the pid that wrote it", () => {
    writeLiveRun(dir, run());
    clearLiveRun(dir, process.pid);
    expect(existsSync(join(dir, LIVE_FILE))).toBe(false);
  });

  it("is not removed by a pid that did not write it", () => {
    writeLiveRun(dir, run({ pid: 424242 }));
    clearLiveRun(dir, process.pid);
    expect(existsSync(join(dir, LIVE_FILE))).toBe(true);
  });

  it("clearing when there is no file, or a broken one, does nothing", () => {
    expect(() => clearLiveRun(dir, process.pid)).not.toThrow();
    writeFileSync(join(dir, LIVE_FILE), "{not json");
    expect(() => clearLiveRun(dir, process.pid)).not.toThrow();
  });

  it("reads as none when the file is absent, unparsable or the wrong shape", () => {
    expect(readLiveRun(dir, { host: "this-host", alive })).toBeNull();
    writeFileSync(join(dir, LIVE_FILE), "{not json");
    expect(readLiveRun(dir, { host: "this-host", alive })).toBeNull();
    writeFileSync(join(dir, LIVE_FILE), JSON.stringify({ pid: "x", targets: "all" }));
    expect(readLiveRun(dir, { host: "this-host", alive })).toBeNull();
  });

  it("reads as none for a dead pid or another host", () => {
    writeLiveRun(dir, run());
    expect(readLiveRun(dir, { host: "this-host", alive: () => false })).toBeNull();
    expect(readLiveRun(dir, { host: "other-host", alive })).toBeNull();
  });

  it("keeps the whole record on disk as JSON", () => {
    writeLiveRun(dir, run());
    expect(JSON.parse(readFileSync(join(dir, LIVE_FILE), "utf8"))).toMatchObject({ mode: "loop", targets: ["development"] });
  });
});
