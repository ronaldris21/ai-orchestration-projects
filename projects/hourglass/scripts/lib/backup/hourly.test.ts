// What the hourly backup does with its folder, and the paths of a run that stop before anything is dumped. Dumps and
// restores are in tests/integration/hourly-backup.test.ts. Every folder here is a temporary one.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lockHolder } from "../lock";
import { type HourlyDeps, deployRunning, pruneHourly, runHourlyBackup } from "./hourly";
import { hourlyToPrune } from "./retention";

const OLD = "hourly-20270101T004100Z-abcdef012345.dump";
const GOOD = "hourly-20270102T004100Z-abcdef012345.dump";
const PROVEN = "hourly-20270101T014100Z-abcdef012345.dump";
/** 24 more good copies, all older than GOOD: the folder holds more than the minimum. */
const FILL = Array.from({ length: 24 }, (_, i) => `hourly-20270101T03${String(i).padStart(2, "0")}00Z-abcdef012345.dump`);
const NOW = new Date("2027-01-03T00:41:00Z");
const nameAt = (ms: number) => `hourly-${new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z")}-abcdef012345.dump`;

let root: string;
let dir: string;
const put = (name: string, record?: { restoredAt: string | null }, folder = dir) => {
  writeFileSync(join(folder, name), "dump");
  if (record) writeFileSync(join(folder, `${name}.json`), JSON.stringify({ checkedAt: "2027-01-01T00:41:00Z", tables: 1, rows: 0, counts: {}, ...record }));
};
const files = () => readdirSync(dir).sort();
const withRecords = (names: readonly string[]) => names.flatMap((n) => [n, `${n}.json`]);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "hg-hourly-"));
  dir = join(root, "hourly");
  mkdirSync(dir);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("pruneHourly", () => {
  beforeEach(() => {
    put(OLD, { restoredAt: null });
    put(PROVEN, { restoredAt: "2027-01-01T01:41:00Z" });
    put(GOOD, { restoredAt: null });
    for (const name of FILL) put(name, { restoredAt: null });
    put("notes.txt");
  });
  const prune = (names: string[], made?: string) => pruneHourly(dir, names, { now: NOW, made });

  it("deletes a named dump with its check file, and nothing else", () => {
    expect(prune([OLD])).toEqual([OLD]);
    expect(files()).toEqual([...withRecords([PROVEN, GOOD, ...FILL]), "notes.txt"].sort());
  });

  it("deletes nothing when the list would leave fewer good copies than the minimum", () => {
    const before = files();
    expect(() => prune([OLD, ...FILL.slice(0, 20)])).toThrow(/nothing deleted: refusing.*would leave 6 good copies/);
    expect(files()).toEqual(before);
  });

  it("deletes nothing when the list would leave fewer days than the folder holds, up to 7", () => {
    const earlier = "hourly-20261230T004100Z-abcdef012345.dump";
    put(earlier, { restoredAt: null });
    const before = files();
    expect(() => prune([earlier])).toThrow(/nothing deleted: refusing/);
    expect(files()).toEqual(before);
  });

  it("deletes nothing when the list names the copy this run made, or one dated later than now", () => {
    const later = "hourly-20270301T004100Z-abcdef012345.dump";
    put(later, { restoredAt: null });
    const before = files();
    expect(() => prune([OLD], OLD)).toThrow(/refusing/);
    expect(() => prune([OLD, later])).toThrow(/refusing/);
    expect(files()).toEqual(before);
  });

  it("does not take a name with no date for a copy", () => {
    const undated = "hourly-20271301T004100Z-abcdef012345.dump";
    put(undated, { restoredAt: null });
    expect(prune([undated, OLD])).toEqual([OLD]);
    expect(files()).toContain(undated);
  });

  it.each([
    ["the newest checked copy", GOOD],
    ["the newest restored copy", PROVEN],
  ])("deletes nothing when %s is on the list", (_, protectedName) => {
    const before = files();
    expect(() => prune([OLD, protectedName])).toThrow(/refusing/);
    expect(files()).toEqual(before);
  });

  it("deletes nothing when the folder holds no checked copy", () => {
    for (const name of [OLD, PROVEN, GOOD, ...FILL]) rmSync(join(dir, `${name}.json`));
    const before = files();
    expect(() => prune([OLD])).toThrow(/refusing/);
    expect(files()).toEqual(before);
  });

  it("refuses a name it did not make, and one that leads outside the folder", () => {
    put(OLD, undefined, root);
    const before = files();
    for (const name of ["notes.txt", `../${OLD}`, join(root, OLD)]) expect(() => prune([OLD, name])).toThrow(/refusing/);
    expect(files()).toEqual(before);
    expect(existsSync(join(root, OLD))).toBe(true);
  });

  it("leaves a link or a folder that wears a copy's name, and what the link points at", () => {
    const linked = "hourly-20261201T004100Z-abcdef012345.dump";
    const folder = "hourly-20261202T004100Z-abcdef012345.dump";
    put("outside.dump", undefined, root);
    symlinkSync(join(root, "outside.dump"), join(dir, linked));
    mkdirSync(join(dir, folder));
    expect(prune([linked, folder])).toEqual([]);
    expect(files()).toEqual(expect.arrayContaining([linked, folder]));
    expect(existsSync(join(root, "outside.dump"))).toBe(true);
  });
});

describe("a clock that is wrong for one run", () => {
  const HOUR = 3_600_000;
  const T = Date.parse("2027-01-10T12:41:00Z");
  const dumps = () => files().filter((n) => n.endsWith(".dump"));
  const atOf = (n: string) => new Date(n.replace(/^hourly-(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d).*/, "$1-$2-$3T$4:$5:00Z"));
  /** One run's folder work: a new good copy, then the clean-up, both at the time the clock shows. */
  const runAt = (ms: number) => {
    const made = nameAt(ms);
    put(made, { restoredAt: null });
    const now = new Date(ms);
    const copies = dumps().map((name) => ({ name, at: atOf(name), checked: true, restored: false }));
    pruneHourly(dir, hourlyToPrune(copies, now), { now, made });
    return made;
  };

  it.each([
    ["30 days ahead", 30 * 24 * HOUR],
    ["30 days behind", -30 * 24 * HOUR],
  ])("%s: every run keeps its own copy and the folder never thins", (_, skew) => {
    for (let i = 72; i > 0; i--) runAt(T - i * HOUR);
    const steady = dumps().length;
    const wrong = runAt(T + skew);
    expect(dumps()).toContain(wrong);
    expect(dumps().length).toBeGreaterThanOrEqual(steady - 1);
    for (let i = 1; i <= 48; i++) {
      const made = runAt(T + i * HOUR);
      expect(dumps()).toContain(made);
    }
    expect(dumps().length).toBeGreaterThanOrEqual(steady);
  });
});

describe("a run that stops before the dump", () => {
  const deps = (o: Partial<HourlyDeps> = {}): HourlyDeps => ({
    // Nothing listens on port 1: reaching the database or its container would fail the run.
    source: { url: "postgres://nobody@127.0.0.1:1/none", container: "db-test", dbName: "none" },
    dir,
    now: () => new Date("2027-01-03T00:41:00Z"),
    runningSha: () => Promise.reject(new Error("must not be asked")),
    deployRunning: async () => false,
    listDump: () => Promise.reject(new Error("must not list")),
    restoreAndCount: () => Promise.reject(new Error("must not restore")),
    freeBytes: () => Number.MAX_SAFE_INTEGER,
    notify: vi.fn(),
    log: () => {},
    ...o,
  });
  const rows = () => readFileSync(join(dir, "runs.tsv"), "utf8").trim().split("\n");

  it("is skipped while a deploy runs, and says so in runs.tsv", async () => {
    const d = deps({ deployRunning: async () => true });
    const run = await runHourlyBackup(d, "launchd");
    expect(run).toMatchObject({ result: "skipped", file: "", deleted: [] });
    expect(files()).toEqual(["runs.tsv"]);
    expect(rows()[0]).toBe("time\ttrigger\tresult\tfile\ttables\trows\tbytes\tseconds\tdeleted\tnote");
    expect(rows()[1]).toContain("2027-01-03T00:41:00.000Z\tlaunchd\tskipped");
    expect(d.notify).not.toHaveBeenCalled();
    expect(statSync(dir).mode & 0o777).toBe(0o700);
    expect(statSync(join(dir, "runs.tsv")).mode & 0o777).toBe(0o600);
  });

  it("masks a password in the note it writes and notifies", async () => {
    const d = deps({ deployRunning: () => Promise.reject(new Error("no route to postgres://owner:not-a-real-pw@db.test:5432/app")) });
    const run = await runHourlyBackup(d, "manual");
    expect(run.note).toBe("no route to postgres://owner:***@db.test:5432/app");
    expect(d.notify).toHaveBeenCalledWith("Hourglass hourly backup failed", run.note);
    expect(rows()[1]).not.toContain("not-a-real-pw");
  });

  it("removes a partial dump that a killed run left an hour ago, and nothing that only looks like one", async () => {
    const leftOver = `${OLD}.partial`;
    const fresh = `${GOOD}.partial`;
    const linked = `${PROVEN}.partial`;
    const other = "notes.dump.partial";
    const anHourAgo = new Date(NOW.getTime() - 3_600_000);
    for (const name of [leftOver, fresh, other]) put(name);
    put("outside.dump", undefined, root);
    symlinkSync(join(root, "outside.dump"), join(dir, linked));
    for (const path of [join(dir, leftOver), join(dir, other), join(root, "outside.dump")]) utimesSync(path, anHourAgo, anHourAgo);
    utimesSync(join(dir, fresh), NOW, NOW);
    const run = await runHourlyBackup(deps({ deployRunning: async () => true }), "launchd");
    expect(run.note).toBe("removed 1 partial dump left by a run that was killed; a deploy is running");
    expect(files()).toEqual([fresh, linked, other, "runs.tsv"].sort());
    expect(existsSync(join(root, "outside.dump"))).toBe(true);
  });

  it("fails, deleting nothing, without room for three more dumps and 1 GB", async () => {
    put(OLD, { restoredAt: null });
    put(GOOD, { restoredAt: null });
    const d = deps({ freeBytes: () => 2 ** 30 + 11 });
    const run = await runHourlyBackup(d, "manual");
    expect(run.result).toBe("failed");
    expect(run.note).toMatch(/free space/);
    expect(d.notify).toHaveBeenCalledWith("Hourglass hourly backup failed", expect.stringMatching(/free space/));
    expect(files()).toEqual([OLD, `${OLD}.json`, GOOD, `${GOOD}.json`, "runs.tsv"].sort());
  });
});

describe("asking whether a deploy is running", () => {
  it("says so when someone holds the lock, and unknown when the question fails", async () => {
    const holder = { backendPid: 1, applicationName: "hglock deploy", since: "2027-01-01T00:00:00Z" };
    expect(await deployRunning(async () => holder)).toBe(true);
    expect(await deployRunning(async () => null)).toBe(false);
    expect(await deployRunning(() => Promise.reject(new Error("down")))).toBe("unknown");
  });

  it("gives up on a server that accepts the connection and never answers", async () => {
    const sockets: Socket[] = [];
    const server = createServer((s) => sockets.push(s));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address() as { port: number };
    try {
      expect(await deployRunning(() => lockHolder("test-silent", { url: `postgres://nobody@127.0.0.1:${port}/none`, timeoutMs: 300 }))).toBe("unknown");
    } finally {
      for (const s of sockets) s.destroy();
      server.close();
    }
  });
});
