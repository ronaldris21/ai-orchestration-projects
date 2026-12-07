// pnpm measure:migration [--table <name>]... (CLK-69): how long do the pending migrations take on a production-sized copy?
// Restores the newest production backup into a rehearsal-named database on the testing server, prints the row count of
// each --table (default time_entries), applies the pending migrations with their timings, then drops the copy. Prints
// only counts and milliseconds, never rows. Reads the backups folder and never writes to it or to production.
import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import postgres from "postgres";
import { runMigrations } from "./lib/db";
import { createRehearsalDb, restoreIntoTesting } from "./lib/deploy/database";
import { BACKUP_NAME, rehearsalDbName } from "./lib/deploy/history";
import { paths } from "./lib/deploy/pipeline";
import { PROJECT_ROOT, maskSecrets } from "./lib/env";

const TABLE_NAME = /^[a-z_][a-z0-9_]*$/;
const DEFAULT_TABLES = ["time_entries"];

/** The most recent backup in a listing of the backups folder: the names sort by timestamp. Null when none match. */
export function newestBackup(names: readonly string[]): string | null {
  return names.filter((n) => BACKUP_NAME.test(n)).sort().at(-1) ?? null;
}

export function tablesFrom(args: readonly string[]): string[] {
  const tables: string[] = [];
  for (let i = 0; i < args.length; i += 2) {
    const table = args[i + 1] ?? "";
    if (args[i] !== "--table" || !TABLE_NAME.test(table)) throw new Error(`usage: pnpm measure:migration [--table <lower_case_name>]... (got "${args[i]} ${table}")`);
    tables.push(table);
  }
  return tables.length ? tables : DEFAULT_TABLES;
}

const say = (line: string) => console.log(maskSecrets(line));

async function measure(tables: readonly string[]): Promise<number> {
  const dir = paths().backups;
  const file = newestBackup(readdirSync(dir));
  if (!file) {
    console.error("no production backup; run a deploy first");
    return 1;
  }
  const sha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: PROJECT_ROOT }).toString().trim();
  const db = await createRehearsalDb(rehearsalDbName(sha));
  try {
    await restoreIntoTesting(join(dir, file), db.name);
    const sql = postgres(db.url, { max: 1, onnotice: () => {} });
    try {
      for (const table of tables) {
        const [row] = await sql<{ n: number }[]>`select count(*)::int as n from ${sql(table)}`;
        say(`${table} ${row?.n} rows`);
      }
    } finally {
      await sql.end();
    }
    const start = Date.now();
    await runMigrations(db.url, { onApplied: (m) => say(`${m.tag} ${m.kind} ${m.ms}ms (attempts ${m.attempts})`) });
    say(`total ${Date.now() - start}ms`);
    return 0;
  } finally {
    await db.drop();
    say(`dropped ${db.name}`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    process.exitCode = await measure(tablesFrom(process.argv.slice(2)));
  } catch (err) {
    console.error(maskSecrets(err instanceof Error ? err.message : String(err)));
    process.exitCode = 1;
  }
}
