// CLK-72: the hourly backup against real dumps and restores. The source is a throwaway database on the testing server
// that stands in for production, and the folder is a temporary one.
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { type HourlyDeps, TestingServerSilent, deployRunning, freeBytes, listDump, restoreAndCount, runHourlyBackup } from "../../scripts/lib/backup/hourly";
import { type MigratedThrowawayDb, createMigratedThrowawayDb } from "../../scripts/lib/db";
import { deployLockHolder, acquireLock, lockHolder } from "../../scripts/lib/lock";

const HOUR = 3_600_000;
const START = Date.parse("2027-01-05T10:41:00Z");
const SHA = "abcdef0123456789abcdef0123456789abcdef01";
const OLD = "hourly-20261201T004100Z-abcdef012345.dump";

let db: MigratedThrowawayDb;
let sql: postgres.Sql;
let root: string;
let dir: string;
let clock = START;

const deps = (o: Partial<HourlyDeps> = {}): HourlyDeps => ({
  source: { url: db.url, container: "db-test", dbName: db.name },
  dir,
  now: () => new Date(clock),
  runningSha: async () => SHA,
  deployRunning: async () => false,
  listDump: (file) => listDump(file, "db-test"),
  restoreAndCount,
  freeBytes,
  notify: vi.fn(),
  log: () => {},
  ...o,
});

const files = () => readdirSync(dir).sort();
const dumps = () => files().filter((f) => f.endsWith(".dump"));
const record = (name: string) => JSON.parse(readFileSync(join(dir, `${name}.json`), "utf8")) as { tables: number; rows: number; counts: Record<string, number>; restoredAt: string | null };
const nameAt = (ms: number) => `hourly-${new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z")}-abcdef012345.dump`;
const putCopy = (name: string) => {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, name), "dump");
  writeFileSync(join(dir, `${name}.json`), JSON.stringify({ checkedAt: "2026-12-01T00:41:00Z", tables: 1, rows: 0, counts: {}, restoredAt: null }));
};
/** The minimum up to an hour before START: 23 hourly copies and one of each of the five days before them. */
const MINIMUM = [...Array.from({ length: 23 }, (_, i) => nameAt(START - (i + 1) * HOUR)), ...Array.from({ length: 5 }, (_, i) => nameAt(START - (i + 2) * 24 * HOUR))];
/** The minimum and one copy more, from long ago: a run at START that succeeds deletes exactly that one. */
const putFull = () => [OLD, ...MINIMUM].forEach(putCopy);
const kept = (names: readonly string[]) => names.flatMap((n) => [n, `${n}.json`]);
const ownSha = () => randomBytes(6).toString("hex");
/** How many throwaway copies of the commit `sha` are on the testing server. */
const rehearsals = async (sha: string) => (await sql`select datname from pg_database where datname like ${`rehearsal\\_${sha}\\_%`}`).length;

beforeAll(async () => {
  db = await createMigratedThrowawayDb("ci");
  sql = postgres(db.url, { max: 1, onnotice: () => {} });
  await sql`create table backup_probe (id int primary key)`;
  await sql`insert into backup_probe values (1), (2)`;
});
afterAll(async () => {
  await sql?.end();
  await db?.drop();
});
beforeEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = mkdtempSync(join(tmpdir(), "hg-hourly-int-"));
  dir = join(root, "hourly");
  clock = START;
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("hourly backup", () => {
  it("two runs leave two copies that each restore to the counts of their moment", async () => {
    const first = await runHourlyBackup(deps(), "launchd");
    expect(first).toMatchObject({ result: "ok", note: "restored", file: "hourly-20270105T104100Z-abcdef012345.dump" });
    await sql`insert into backup_probe values (3)`;
    clock += HOUR;
    const second = await runHourlyBackup(deps(), "launchd");
    expect(second).toMatchObject({ result: "ok", note: "", file: "hourly-20270105T114100Z-abcdef012345.dump" });
    expect(second.tables).toBeGreaterThan(5);

    expect(dumps()).toEqual([first.file, second.file]);
    for (const [run, probe] of [[first, 2], [second, 3]] as const) {
      const restored = await restoreAndCount(join(dir, run.file));
      expect(restored["public.backup_probe"]).toBe(probe);
      expect(restored).toEqual(record(run.file).counts);
      expect(statSync(join(dir, run.file)).mode & 0o777).toBe(0o600);
      expect(statSync(join(dir, `${run.file}.json`)).mode & 0o777).toBe(0o600);
    }
    expect(record(first.file).restoredAt).not.toBeNull();
    expect(record(second.file).restoredAt).toBeNull();
    expect(readFileSync(join(dir, "runs.tsv"), "utf8").trim().split("\n")).toHaveLength(3);
    await sql`delete from backup_probe where id = 3`;
  });

  it("restores in full again once the last full restore is more than 24 hours old", async () => {
    const restore = vi.fn(restoreAndCount);
    await runHourlyBackup(deps({ restoreAndCount: restore }), "launchd");
    clock += 24 * HOUR;
    await runHourlyBackup(deps({ restoreAndCount: restore }), "launchd");
    expect(restore).toHaveBeenCalledTimes(1);
    clock += HOUR;
    expect((await runHourlyBackup(deps({ restoreAndCount: restore }), "launchd")).note).toBe("restored");
    expect(restore).toHaveBeenCalledTimes(2);
  });

  it("needs no write on the source and takes no deploy lock", async () => {
    // Every session on the source is read-only from here: one write anywhere in the run would fail it.
    await sql.unsafe(`alter database "${db.name}" set default_transaction_read_only = on`);
    try {
      let holder = "not looked";
      const run = await runHourlyBackup(
        deps({
          listDump: async (file) => {
            holder = (await deployLockHolder())?.applicationName ?? "";
            return listDump(file, "db-test");
          },
        }),
        "manual",
      );
      expect(run.result).toBe("ok");
      expect(holder).not.toContain(`pid=${process.pid}@`);
      expect(holder).not.toBe("not looked");
    } finally {
      await sql`set default_transaction_read_only = off`;
      await sql.unsafe(`alter database "${db.name}" reset default_transaction_read_only`);
    }
  });

  it("is skipped while the lock it asks about is held, and runs when it is free", async () => {
    // A name of this run's own: the real deploy lock belongs to deploys.
    const name = `deploy-test-${process.pid}-${randomBytes(4).toString("hex")}`;
    const asks = deps({ deployRunning: () => deployRunning(() => lockHolder(name)) });
    const lock = await acquireLock(name);
    try {
      expect((await runHourlyBackup(asks, "launchd")).result).toBe("skipped");
      expect(dumps()).toEqual([]);
    } finally {
      await lock.release();
    }
    expect(await lockHolder(name)).toBeNull();
    expect((await runHourlyBackup(asks, "launchd")).result).toBe("ok");
    await (await acquireLock(name)).release();
  });

  it("copies when the testing server does not answer, and says it was not restored", async () => {
    putFull();
    const d = deps({
      deployRunning: () => deployRunning(() => lockHolder("test-unreachable", { url: "postgres://nobody@127.0.0.1:1/none" })),
      restoreAndCount: () => Promise.reject(new TestingServerSilent("connect ECONNREFUSED")),
    });
    const run = await runHourlyBackup(d, "launchd");
    expect(run).toMatchObject({ result: "ok", note: "not restored: the testing server did not answer", deleted: [OLD] });
    expect(record(run.file).restoredAt).toBeNull();
    expect(dumps()).toEqual([...MINIMUM, run.file].sort());
    expect(d.notify).not.toHaveBeenCalled();
  });

  it.each([
    ["the dump lists fewer tables than were counted", { listDump: async () => 1 }, /lists 1 tables/],
    ["the dump can't be listed", { listDump: () => Promise.reject(new Error("pg_restore --list exited with 1:\nCONTEXT: a row")) }, /^pg_restore --list exited with 1:$/],
  ])("a failed check (%s) writes no check file and deletes nothing", async (_, broken, note) => {
    putFull();
    const d = deps(broken);
    const run = await runHourlyBackup(d, "launchd");
    expect(run.result).toBe("failed");
    expect(run.note).toMatch(note);
    expect(files()).toEqual([...kept([OLD, ...MINIMUM]), run.file, "runs.tsv"].sort());
    expect(d.notify).toHaveBeenCalledOnce();
  });

  it("a failed dump leaves no file and deletes nothing", async () => {
    putFull();
    const missing = new URL(db.url);
    missing.pathname = "/ci_0000000000000_000000";
    const d = deps({ source: { url: missing.toString(), container: "db-test", dbName: "ci_0000000000000_000000" } });
    const run = await runHourlyBackup(d, "launchd");
    expect(run).toMatchObject({ result: "failed", file: "" });
    expect(files()).toEqual([...kept([OLD, ...MINIMUM]), "runs.tsv"].sort());
    expect(d.notify).toHaveBeenCalledOnce();
  });

  it.each([
    ["has other counts", async () => ({ "public.backup_probe": 99 }), /restore does not match.*backup_probe/],
    ["fails", () => Promise.reject(new Error("pg_restore exited with 1")), /full restore failed: pg_restore/],
  ])("a full restore that %s takes the copy's check file away and deletes no copy", async (_, restore, note) => {
    putFull();
    const d = deps({ restoreAndCount: restore });
    const run = await runHourlyBackup(d, "launchd");
    expect(run).toMatchObject({ result: "failed", deleted: [] });
    expect(run.note).toMatch(note);
    expect(run.note).toContain("this copy does not count and no copy was deleted");
    // Older copies inside and outside the window all survive; the dump that failed stays, without its check file.
    expect(files()).toEqual([...kept([OLD, ...MINIMUM]), run.file, "runs.tsv"].sort());
    expect(d.notify).toHaveBeenCalledOnce();
  });

  it("a wrong clock never costs the copies it finds: ahead once, right again, then behind once", async () => {
    putFull();
    const ahead = await runHourlyBackup(deps({ now: () => new Date(START + 30 * 24 * HOUR) }), "launchd");
    expect(ahead).toMatchObject({ result: "ok", note: "restored" });
    expect(ahead.deleted.length).toBeLessThanOrEqual(2);

    // Right again. The copy dated ahead is left alone and named, and its restore, dated ahead too, is no recent one.
    const right = await runHourlyBackup(deps(), "launchd");
    expect(right).toMatchObject({ result: "ok", note: `restored; left alone, dated later than now: ${ahead.file}` });
    expect(right.deleted.length).toBeLessThanOrEqual(2);
    expect(dumps()).toEqual(expect.arrayContaining([ahead.file, right.file]));

    const before = dumps();
    expect(before.length).toBeGreaterThanOrEqual(24);
    const behind = await runHourlyBackup(deps({ now: () => new Date(START - 30 * 24 * HOUR) }), "launchd");
    expect(behind).toMatchObject({ result: "ok", deleted: [] });
    expect(dumps()).toEqual([...before, behind.file].sort());
  });

  it("leaves no restored copy on the testing server", async () => {
    const sha = ownSha();
    const run = await runHourlyBackup(deps({ runningSha: async () => sha }), "launchd");
    expect(run.note).toBe("restored");
    expect(await rehearsals(sha)).toBe(0);
  });

  it("a real restore of a damaged dump fails the run and keeps the earlier restored copy", async () => {
    const sha = ownSha();
    const good = await runHourlyBackup(deps(), "launchd");
    clock += 30 * 24 * HOUR;
    const run = await runHourlyBackup(
      deps({
        runningSha: async () => sha,
        listDump: async (file) => {
          const tables = await listDump(file, "db-test");
          writeFileSync(file, readFileSync(file).subarray(0, statSync(file).size - 512));
          return tables;
        },
      }),
      "launchd",
    );
    expect(run.result).toBe("failed");
    expect(run.note).toMatch(/full restore failed/);
    expect(run.deleted).toEqual([]);
    expect(dumps()).toEqual([good.file, run.file]);
    expect(files()).not.toContain(`${run.file}.json`);
    expect(await rehearsals(sha)).toBe(0);
  });
});
