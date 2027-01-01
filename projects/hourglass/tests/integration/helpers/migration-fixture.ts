// Migration folders for runner tests. They start from a frozen folder with its own SQL files and journal and never read
// drizzle/, so a new migration in drizzle/ (a concurrently one included) can't change what these tests start from.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseHeader } from "../../../scripts/lib/migration-sql";

/** Two transactional migrations: `app_meta (key, value)` and `widgets (id, ws)`. Never edit it; append extras instead. */
export const FROZEN_MIGRATIONS = join(import.meta.dirname, "..", "fixtures", "migrations");

type Journal = { entries: { idx: number; version: string; when: number; tag: string; breakpoints: boolean }[] };

const readJournal = (dir: string): Journal => JSON.parse(readFileSync(join(dir, "meta", "_journal.json"), "utf8")) as Journal;
const writeJournal = (dir: string, journal: Journal) => writeFileSync(join(dir, "meta", "_journal.json"), JSON.stringify(journal, null, 2));

export const FROZEN_TAGS: readonly string[] = readJournal(FROZEN_MIGRATIONS).entries.map((e) => e.tag);

export type MigrationFolder = { dir: string; tags: string[]; remove: () => void };
export type FixtureFolder = MigrationFolder & { tag: (name: string) => string };

function copyOf(source: string, prefix: string): { dir: string; remove: () => void } {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  cpSync(source, dir, { recursive: true });
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

/** A copy of FROZEN_MIGRATIONS with `extras` appended in order. `tag(name)` gives the tag an extra was written under. */
export function fixtureFolder(extras: { name: string; sql: string }[]): FixtureFolder {
  const copy = copyOf(FROZEN_MIGRATIONS, "hg-migrations-");
  const journal = readJournal(copy.dir);
  const byName = new Map<string, string>();
  for (const extra of extras) {
    const last = journal.entries[journal.entries.length - 1]!;
    const idx = last.idx + 1;
    const tag = `${String(idx).padStart(4, "0")}_${extra.name}`;
    journal.entries.push({ idx, version: last.version, when: last.when + 1000, tag, breakpoints: true });
    writeFileSync(join(copy.dir, `${tag}.sql`), extra.sql);
    byName.set(extra.name, tag);
  }
  writeJournal(copy.dir, journal);
  const tag = (name: string) => {
    const found = byName.get(name);
    if (!found) throw new Error(`no fixture migration named ${name}`);
    return found;
  };
  return { ...copy, tags: journal.entries.map((e) => e.tag), tag };
}

/** A copy of `source` whose journal stops before the migration whose tag matches `tag`: the database as it was until then. */
export function beforeMigration(source: string, tag: RegExp): MigrationFolder {
  const copy = copyOf(source, "hg-migrations-until-");
  const journal = readJournal(copy.dir);
  const cut = journal.entries.findIndex((e) => tag.test(e.tag));
  if (cut < 0) {
    copy.remove();
    throw new Error(`no migration matches ${String(tag)}`);
  }
  journal.entries = journal.entries.slice(0, cut);
  writeJournal(copy.dir, journal);
  return { ...copy, tags: journal.entries.map((e) => e.tag) };
}

/**
 * A copy of `source` whose journal stops before its first concurrently migration: the part Drizzle's own migrate() can
 * run. A prefix, not a filter, so the database's last created_at stays below every migration left for runMigrations.
 */
export function beforeFirstConcurrently(source: string): MigrationFolder {
  const copy = copyOf(source, "hg-migrations-tx-");
  const journal = readJournal(copy.dir);
  const cut = journal.entries.findIndex((e) => parseHeader(readFileSync(join(copy.dir, `${e.tag}.sql`), "utf8")).kind === "concurrently");
  if (cut >= 0) journal.entries = journal.entries.slice(0, cut);
  writeJournal(copy.dir, journal);
  return { ...copy, tags: journal.entries.map((e) => e.tag) };
}

/** A copy of `source` whose journal ends at `tag`: a database as the version that shipped that migration left it. */
export function throughTag(source: string, tag: string): MigrationFolder {
  const copy = copyOf(source, "hg-migrations-through-");
  const journal = readJournal(copy.dir);
  const last = journal.entries.findIndex((e) => e.tag === tag);
  if (last < 0) {
    copy.remove();
    throw new Error(`no migration ${tag} in ${source}`);
  }
  journal.entries = journal.entries.slice(0, last + 1);
  writeJournal(copy.dir, journal);
  return { ...copy, tags: journal.entries.map((e) => e.tag) };
}
