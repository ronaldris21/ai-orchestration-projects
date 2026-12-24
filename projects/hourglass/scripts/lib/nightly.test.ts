import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { launchdPlist } from "./cd/launchd";
import { SLOT_LOCK_OPTS } from "./ci-slots";
import { LockBusyError, LockLostError, withLock } from "./lock";
import { EXIT_BUSY, NIGHTLY_AT, NIGHTLY_LABEL, type NightlyDeps, nightlyCommand, nightlyLock, runNightlyCi } from "./nightly";
import { pidAlive } from "./proc";

vi.mock("./lock", async (original) => ({ ...(await original<typeof import("./lock")>()), withLock: vi.fn(async () => 0) }));

const SHA = "c".repeat(40);

describe("nightlyCommand", () => {
  let dir: string;
  let notified: string[];
  let calls: string[];
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "clk246-nightly-"));
    notified = [];
    calls = [];
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  type Night = { exit?: number; failing?: string; recordAt?: Date; fetchError?: string };
  const deps = (night: Night = {}): NightlyDeps => ({
    lock: (fn) => fn(new AbortController().signal),
    fetch: async () => {
      calls.push("fetch");
      if (night.fetchError) throw new Error(night.fetchError);
    },
    tip: () => SHA,
    prepare: async (sha) => (calls.push(`prepare ${sha.slice(0, 4)}`), "/wt"),
    runCi: async (cwd) => {
      calls.push(`ci ${cwd}`);
      mkdirSync(join(dir, "ci-sha"), { recursive: true });
      const stages = [{ name: "test:integration:deploy", ok: night.failing === undefined, seconds: 1 }];
      writeFileSync(join(dir, "ci-sha", `${SHA}.json`), JSON.stringify({ ok: night.failing === undefined, deployTests: "ran", startedAt: (night.recordAt ?? new Date(2000)).toISOString(), stages }));
      return night.exit ?? (night.failing ? 1 : 0);
    },
    recordFile: (sha) => join(dir, "ci-sha", `${sha}.json`),
    notify: (title) => notified.push(title),
    log: () => {},
    now: () => new Date(1000),
    runsDir: join(dir, "runs"),
    inboxDir: join(dir, "inbox"),
  });
  const rows = () => readFileSync(join(dir, "runs", "nightly.tsv"), "utf8").trim().split("\n").slice(1).map((l) => l.split("\t").slice(1));
  const complaints = () => (existsSync(join(dir, "inbox")) ? readdirSync(join(dir, "inbox")) : []);

  it("green: a row, no notification, no complaint", async () => {
    expect(await nightlyCommand([], deps())).toBe(0);
    expect(calls).toEqual(["fetch", "prepare cccc", "ci /wt"]);
    expect(rows()).toEqual([[SHA, "green", join(dir, "ci-sha", `${SHA}.json`), "-"]]);
    expect(notified).toEqual([]);
    expect(complaints()).toEqual([]);
  });

  it("red: notifies once, files one complaint per commit and adds a row each night", async () => {
    expect(await nightlyCommand([], deps({ failing: "stage" }))).toBe(1);
    expect(notified).toEqual([`Hourglass nightly: dev ${SHA.slice(0, 12)} red at test:integration:deploy`]);
    expect(await nightlyCommand([], deps({ failing: "stage" }))).toBe(1);
    expect(complaints()).toHaveLength(1);
    expect(complaints()[0]).toMatch(new RegExp(`^\\d{8}-\\d{6}-nightly-deploy-tests-${SHA.slice(0, 12)}\\.md$`));
    const body = readFileSync(join(dir, "inbox", complaints()[0]!), "utf8");
    for (const line of ["persona: nightly", "type: bug", "severity: 2", `build: ${SHA.slice(0, 12)}`, "`test:integration:deploy`", "Log: "]) expect(body).toContain(line);
    expect(rows()).toHaveLength(2);
  });

  it("is red when the run fails and left only an older record of the same commit", async () => {
    expect(await nightlyCommand([], deps({ exit: 1, recordAt: new Date(0) }))).toBe(1);
    expect(rows()).toEqual([[SHA, "red", "-", "ci"]]);
  });

  it("a failed fetch is red: notified and filed", async () => {
    expect(await nightlyCommand([], deps({ fetchError: "offline" }))).toBe(1);
    expect(notified).toEqual(["Hourglass nightly: dev unknown red at fetch"]);
    expect(complaints()).toHaveLength(1);
  });

  it("a night that cannot start is notified, filed and in the tsv, from local files only", async () => {
    await expect(nightlyCommand([], { ...deps(), lock: async () => Promise.reject(new Error("connect ECONNREFUSED")) })).rejects.toThrow("ECONNREFUSED");
    expect(notified).toEqual(["Hourglass nightly could not run"]);
    expect(rows()).toEqual([["unknown", "red", "-", "lock"]]);
    expect(complaints()).toHaveLength(1);
    const body = readFileSync(join(dir, "inbox", complaints()[0]!), "utf8");
    for (const line of ["`lock`", "ECONNREFUSED", `Log: ${join(dir, "runs", "launchd.log")}`]) expect(body).toContain(line);
  });

  /** A lock that is lost when `lost` aborts, rejecting at once as `withLock` does while its work is still running. */
  const losable = (lost: AbortController): NightlyDeps["lock"] => (fn) =>
    new Promise((resolve, reject) => {
      lost.signal.addEventListener("abort", () => reject(lost.signal.reason), { once: true });
      fn(lost.signal).then(resolve, reject);
    });
  it("losing the lock kills the CI process group, waits for it, and records one red night", async () => {
    const lost = new AbortController();
    const pidFile = join(dir, "pids");
    // A stand-in CI with a child of its own, both alive for a minute unless the group is killed. It takes a while to
    // stop, as a real run does while it cleans up.
    const script = `process.on("SIGTERM", () => setTimeout(() => process.exit(), 500));
const c = require("node:child_process").spawn(process.execPath, ["-e", "setTimeout(() => {}, 60000)"], { stdio: "inherit" });
require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, process.pid + " " + c.pid); setTimeout(() => {}, 60000);`;
    const night = nightlyCommand([], { ...deps(), lock: losable(lost), runCi: async (_cwd, logFile, signal) => runNightlyCi(dir, logFile, signal, [process.execPath, "-e", script]) });
    const failed = expect(night).rejects.toThrow("lost");
    await vi.waitFor(() => expect(readFileSync(pidFile, "utf8")).toMatch(/^\d+ \d+$/), { timeout: 20_000 });
    const pids = readFileSync(pidFile, "utf8").split(" ").map(Number);
    try {
      lost.abort(new LockLostError("nightly", "connection-closed", "the holding connection closed"));
      await failed;
      expect(pidAlive(pids[0]!)).toBe(false); // the nightly did not end before its CI had
      await vi.waitFor(() => expect(pids.filter((pid) => pidAlive(pid))).toEqual([]), { timeout: 5000 });
    } finally {
      for (const pid of pids) if (pidAlive(pid)) process.kill(pid, "SIGKILL");
    }
    expect(rows()).toEqual([["unknown", "red", "-", "lock"]]);
    expect(notified).toEqual(["Hourglass nightly could not run"]);
    expect(complaints()).toHaveLength(1);
  });

  it("starts no CI once the lock is lost", async () => {
    const lost = new AbortController();
    const night = nightlyCommand([], { ...deps(), lock: losable(lost), prepare: async () => (lost.abort(new LockLostError("nightly", "connection-closed", "closed")), "/wt") });
    await expect(night).rejects.toThrow("lost");
    expect(calls).toEqual(["fetch"]);
    expect(rows()).toEqual([["unknown", "red", "-", "lock"]]);
  });

  it("takes the nightly lock with no heartbeat check, as CI slots do", async () => {
    await nightlyLock(async () => 0);
    expect(withLock).toHaveBeenCalledWith("nightly", expect.any(Function), SLOT_LOCK_OPTS);
  });

  it("does nothing on --dry-run, a bad argument or a held lock", async () => {
    expect(await nightlyCommand(["--dry-run"], deps())).toBe(0);
    expect(await nightlyCommand(["--now"], deps())).toBe(2);
    expect(await nightlyCommand([], { ...deps(), lock: async () => Promise.reject(new LockBusyError("nightly", null)) })).toBe(EXIT_BUSY);
    expect(calls).toEqual([]);
  });
});

describe("the nightly agent", () => {
  const plist = launchdPlist({
    label: NIGHTLY_LABEL,
    node: "/opt/node/bin/node",
    tsxCli: "/repo/p/node_modules/tsx/dist/cli.mjs",
    root: "/repo/p",
    path: "/usr/bin",
    logFile: "/repo/p/.ai-setup/runs/nightly/launchd.log",
    command: "nightly",
    schedule: { calendar: NIGHTLY_AT },
  });

  it("starts `pipeline nightly` daily at 03:17, and neither at load nor kept alive", () => {
    expect(plist).toContain("<string>dev.hourglass.nightly</string>");
    expect(plist).toMatch(/<string>scripts\/pipeline\.ts<\/string>\s+<string>nightly<\/string>/);
    expect(plist).toMatch(/<key>StartCalendarInterval<\/key>\s+<dict>\s+<key>Hour<\/key>\s+<integer>3<\/integer>\s+<key>Minute<\/key>\s+<integer>17<\/integer>/);
    expect(plist).toMatch(/<key>RunAtLoad<\/key>\s+<false\/>/);
    expect(plist).not.toContain("KeepAlive");
  });
});
