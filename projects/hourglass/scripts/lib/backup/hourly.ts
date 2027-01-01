// One hourly backup of production (CLK-72): dump, cheap check, once a day a full restore, then retention. It writes only
// in its own folder and on the testing server; the source is read in one read-only transaction (backupProduction). It
// takes no lock, and asks about the deploy lock only to skip that hour. Nothing here defaults to production: the caller
// names the source and the folder.
import { appendFileSync, chmodSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, statSync, statfsSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import type { notify } from "../cd/run";
import { type DbTarget, type Rehearsal, backupProduction, createRehearsalDb, restoreIntoTesting, sweepRehearsalDbs, tableCounts } from "../deploy/database";
import { COMPOSE_FILE } from "../deploy/docker";
import { CommandError, run } from "../deploy/exec";
import { type TableCounts, countMismatches, rehearsalDbName, tagOf } from "../deploy/history";
import { maskSecrets } from "../env";
import { deployLockHolder } from "../lock";
import { HOURLY_NAME, type HourlyBackup, hourlyToPrune, newestOf } from "./retention";

const FREE_SPARE_BYTES = 2 ** 30;
const FULL_RESTORE_EVERY_MS = 24 * 3_600_000;
const UNKNOWN_SHA = "000000000000";
const RUNS_HEADER = "time\ttrigger\tresult\tfile\ttables\trows\tbytes\tseconds\tdeleted\tnote";

/** restoreAndCount could not get a copy to restore into. The hourly copy still counts. */
export class TestingServerSilent extends Error {
  override name = "TestingServerSilent";
}

export type HourlyDeps = {
  source: DbTarget;
  dir: string;
  now: () => Date;
  runningSha: () => Promise<string>;
  deployRunning: () => Promise<boolean | "unknown">;
  /** Tables with data in the dump. */
  listDump: (file: string) => Promise<number>;
  /** Restores into a throwaway copy, counts, and drops it. */
  restoreAndCount: (file: string) => Promise<TableCounts>;
  freeBytes: (dir: string) => number;
  notify: typeof notify;
  log: (message: string) => void;
};

export type BackupRun = {
  time: string;
  trigger: "launchd" | "manual";
  result: "ok" | "failed" | "skipped";
  file: string;
  tables: number;
  rows: number;
  bytes: number;
  seconds: number;
  deleted: string[];
  note: string;
};

/** `<dump>.json`: table names and numbers only. A dump without it is not a good copy. */
type CheckRecord = { checkedAt: string; tables: number; rows: number; counts: TableCounts; restoredAt: string | null };
type Copy = HourlyBackup & { bytes: number; record: CheckRecord | null };

const firstLine = (err: unknown) => (err instanceof Error ? err.message : String(err)).split("\n")[0]!;
const stamp = (at: Date) => at.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
const atOf = (s: string) => new Date(s.replace(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)/, "$1-$2-$3T$4:$5:"));

function readRecord(dump: string): CheckRecord | null {
  try {
    const record = JSON.parse(readFileSync(`${dump}.json`, "utf8")) as CheckRecord;
    return typeof record?.checkedAt === "string" ? record : null;
  } catch {
    return null;
  }
}

function writeRecord(dump: string, record: CheckRecord): void {
  const partial = `${dump}.json.partial`;
  rmSync(partial, { force: true });
  writeFileSync(partial, `${JSON.stringify(record)}\n`, { mode: 0o600, flag: "wx" });
  renameSync(partial, `${dump}.json`);
}

/** The dumps this job made: regular files with its name. A link or a folder wearing the name is not one. */
function readCopies(dir: string): Copy[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const stamped = HOURLY_NAME.exec(entry.name)?.[1];
    if (!stamped || !entry.isFile()) return [];
    const path = join(dir, entry.name);
    const record = readRecord(path);
    return [{ name: entry.name, at: atOf(stamped), checked: record !== null, restored: Boolean(record?.restoredAt), bytes: statSync(path).size, record }];
  });
}

/** Deletes dump and json. Reads the folder again and refuses, deleting nothing, if a protected file is on the list. */
export function pruneHourly(dir: string, names: readonly string[]): string[] {
  if (!names.length) return [];
  const copies = readCopies(dir);
  const checked = newestOf(copies, (c) => c.checked)?.name;
  if (!checked) throw new Error("refusing to delete: the folder holds no checked copy");
  const restored = newestOf(copies, (c) => c.restored)?.name;
  const refused = names.filter((n) => !HOURLY_NAME.test(n) || n === checked || n === restored);
  if (refused.length) throw new Error(`refusing to delete ${refused.join(", ")}: protected, or not an hourly copy`);
  const own = new Set(copies.map((c) => c.name));
  const doomed = names.filter((n) => own.has(n));
  for (const name of doomed) {
    rmSync(join(dir, `${name}.json`), { force: true });
    rmSync(join(dir, name));
  }
  return doomed;
}

/** How many tables have data in the dump, read by pg_restore in `container`. It opens no database. */
export async function listDump(file: string, container: DbTarget["container"]): Promise<number> {
  const fd = openSync(file, "r");
  try {
    const r = await run("docker", ["compose", "-f", COMPOSE_FILE, "exec", "-T", container, "pg_restore", "--list"], { stdinFd: fd });
    if (r.code !== 0) throw new CommandError("pg_restore --list", r);
    return r.out.split("\n").filter((line) => /^\d+; \d+ \d+ TABLE DATA /.test(line)).length;
  } finally {
    closeSync(fd);
  }
}

/** The full check: restore into a throwaway database on the testing server, count every table, drop it. */
export async function restoreAndCount(file: string): Promise<TableCounts> {
  let copy: Rehearsal;
  try {
    await sweepRehearsalDbs();
    copy = await createRehearsalDb(rehearsalDbName(HOURLY_NAME.exec(basename(file))?.[2] ?? UNKNOWN_SHA));
  } catch (err) {
    throw new TestingServerSilent(firstLine(err));
  }
  try {
    await restoreIntoTesting(file, copy.name);
    return await tableCounts(copy.url);
  } finally {
    await copy.drop();
  }
}

/** Whether a deploy holds its lock. "unknown" when the question gets no answer: then no deploy can run either. */
export async function deployRunning(look: () => Promise<unknown> = deployLockHolder): Promise<boolean | "unknown"> {
  try {
    return (await look()) !== null;
  } catch {
    return "unknown";
  }
}

export function freeBytes(dir: string): number {
  const { bavail, bsize } = statfsSync(dir);
  return bavail * bsize;
}

/** Dumps the source into a new file and checks it. The check file is written only when the check passes. */
async function dumpAndCheck(deps: HourlyDeps, backup: BackupRun, notes: string[]): Promise<TableCounts> {
  const need = 3 * (newestOf(readCopies(deps.dir))?.bytes ?? 0) + FREE_SPARE_BYTES;
  const free = deps.freeBytes(deps.dir);
  if (free < need) throw new Error(`not enough free space: ${free} bytes free, ${need} needed`);
  let sha = tagOf(await deps.runningSha().catch(() => ""));
  if (!/^[0-9a-f]{12}$/.test(sha)) {
    sha = UNKNOWN_SHA;
    notes.push("running commit unknown");
  }
  const name = `hourly-${stamp(deps.now())}-${sha}.dump`;
  const file = join(deps.dir, name);
  if (existsSync(file)) throw new Error(`${name} already exists`);
  const counts = await backupProduction(file, deps.source);
  const tables = Object.keys(counts).length;
  const rows = Object.values(counts).reduce((a, b) => a + b, 0);
  Object.assign(backup, { file: name, tables, rows, bytes: statSync(file).size });
  if (!tables) throw new Error("the source has no tables");
  const listed = await deps.listDump(file);
  if (listed !== tables) throw new Error(`the dump lists ${listed} tables with data, the source had ${tables}`);
  writeRecord(file, { checkedAt: deps.now().toISOString(), tables, rows, counts, restoredAt: null });
  return counts;
}

/** Restores the new copy when no copy was restored in the last 24 hours. Returns why the run failed, or null. */
async function restoreIfDue(deps: HourlyDeps, file: string, counts: TableCounts, notes: string[]): Promise<string | null> {
  const last = Math.max(0, ...readCopies(deps.dir).flatMap((c) => (c.record?.restoredAt ? [Date.parse(c.record.restoredAt)] : [])));
  if (deps.now().getTime() - last <= FULL_RESTORE_EVERY_MS) return null;
  let restored: TableCounts;
  try {
    restored = await deps.restoreAndCount(file);
  } catch (err) {
    if (!(err instanceof TestingServerSilent)) return `full restore failed: ${firstLine(err)}`;
    notes.push("not restored: the testing server did not answer");
    return null;
  }
  const mismatches = countMismatches(counts, restored);
  if (mismatches.length) return `restore does not match the source: ${mismatches.join("; ")}`;
  writeRecord(file, { ...readRecord(file)!, restoredAt: deps.now().toISOString() });
  notes.push("restored");
  return null;
}

function appendRow(dir: string, r: BackupRun): void {
  const file = join(dir, "runs.tsv");
  if (!existsSync(file)) appendFileSync(file, `${RUNS_HEADER}\n`, { mode: 0o600 });
  const row = [r.time, r.trigger, r.result, r.file, r.tables, r.rows, r.bytes, r.seconds, r.deleted.length, r.note];
  appendFileSync(file, `${row.map((v) => String(v).replace(/[\t\r\n]+/g, " ") || "-").join("\t")}\n`);
}

export async function runHourlyBackup(deps: HourlyDeps, trigger: BackupRun["trigger"]): Promise<BackupRun> {
  const start = deps.now();
  const backup: BackupRun = { time: start.toISOString(), trigger, result: "ok", file: "", tables: 0, rows: 0, bytes: 0, seconds: 0, deleted: [], note: "" };
  const notes: string[] = [];
  const fail = (why: string) => {
    backup.result = "failed";
    notes.push(why);
  };
  try {
    mkdirSync(deps.dir, { recursive: true, mode: 0o700 });
    chmodSync(deps.dir, 0o700);
    if ((await deps.deployRunning()) === true) {
      backup.result = "skipped";
      notes.push("a deploy is running");
    } else {
      const counts = await dumpAndCheck(deps, backup, notes);
      // A failed full restore still prunes: the newest restored copy is protected, and the disk must not fill up.
      const problem = await restoreIfDue(deps, join(deps.dir, backup.file), counts, notes);
      if (problem) fail(problem);
      backup.deleted = pruneHourly(deps.dir, hourlyToPrune(readCopies(deps.dir)));
    }
  } catch (err) {
    // The first line only: later lines of a Postgres error can quote rows.
    fail(firstLine(err));
    if (backup.file && !existsSync(join(deps.dir, backup.file))) backup.file = "";
  }
  backup.note = maskSecrets(notes.join("; "));
  backup.seconds = Math.round((deps.now().getTime() - start.getTime()) / 1000);
  if (backup.result === "failed") deps.notify("Hourglass hourly backup failed", backup.note);
  try {
    appendRow(deps.dir, backup);
  } catch (err) {
    deps.log(`could not write runs.tsv: ${firstLine(err)}`);
  }
  deps.log(`hourly backup ${backup.result}: ${backup.file || "no file"}${backup.note ? ` (${backup.note})` : ""}`);
  return backup;
}
