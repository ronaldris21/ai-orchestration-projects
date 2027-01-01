// What the hourly backup does with its folder, and the paths of a run that stop before anything is dumped. Dumps and
// restores are in tests/integration/hourly-backup.test.ts. Every folder here is a temporary one.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type Socket } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { lockHolder } from "../lock";
import { type HourlyDeps, deployRunning, pruneHourly, runHourlyBackup } from "./hourly";

const OLD = "hourly-20270101T004100Z-abcdef012345.dump";
const GOOD = "hourly-20270102T004100Z-abcdef012345.dump";
const PROVEN = "hourly-20270101T014100Z-abcdef012345.dump";

let root: string;
let dir: string;
const put = (name: string, record?: { restoredAt: string | null }, folder = dir) => {
  writeFileSync(join(folder, name), "dump");
  if (record) writeFileSync(join(folder, `${name}.json`), JSON.stringify({ checkedAt: "2027-01-01T00:41:00Z", tables: 1, rows: 0, counts: {}, ...record }));
};
const files = () => readdirSync(dir).sort();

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
    put("notes.txt");
  });

  it("deletes a named dump with its check file, and nothing else", () => {
    expect(pruneHourly(dir, [OLD])).toEqual([OLD]);
    expect(files()).toEqual([PROVEN, `${PROVEN}.json`, GOOD, `${GOOD}.json`, "notes.txt"].sort());
  });

  it.each([
    ["the newest checked copy", GOOD],
    ["the newest restored copy", PROVEN],
  ])("deletes nothing when %s is on the list", (_, protectedName) => {
    const before = files();
    expect(() => pruneHourly(dir, [OLD, protectedName])).toThrow(/refusing/);
    expect(files()).toEqual(before);
  });

  it("deletes nothing when the folder holds no checked copy", () => {
    for (const name of [OLD, PROVEN, GOOD]) rmSync(join(dir, `${name}.json`));
    const before = files();
    expect(() => pruneHourly(dir, [OLD])).toThrow(/refusing/);
    expect(files()).toEqual(before);
  });

  it("refuses a name it did not make, and one that leads outside the folder", () => {
    put(OLD, undefined, root);
    const before = files();
    for (const name of ["notes.txt", `../${OLD}`, join(root, OLD)]) expect(() => pruneHourly(dir, [OLD, name])).toThrow(/refusing/);
    expect(files()).toEqual(before);
    expect(existsSync(join(root, OLD))).toBe(true);
  });

  it("leaves a link or a folder that wears a copy's name, and what the link points at", () => {
    const linked = "hourly-20261201T004100Z-abcdef012345.dump";
    const folder = "hourly-20261202T004100Z-abcdef012345.dump";
    put("outside.dump", undefined, root);
    symlinkSync(join(root, "outside.dump"), join(dir, linked));
    mkdirSync(join(dir, folder));
    expect(pruneHourly(dir, [linked, folder])).toEqual([]);
    expect(files()).toEqual(expect.arrayContaining([linked, folder]));
    expect(existsSync(join(root, "outside.dump"))).toBe(true);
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
