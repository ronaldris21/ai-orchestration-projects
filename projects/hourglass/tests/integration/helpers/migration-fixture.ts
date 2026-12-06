// A temporary copy of drizzle/ with extra migrations appended, so tests exercise the runner without touching the real journal.
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MIGRATIONS_DIR } from "../../../scripts/lib/db";
import { parseHeader } from "../../../scripts/lib/migration-sql";

export type FixtureFolder = { dir: string; remove: () => void };

/** `extras` become migrations numbered after the real ones, in order, each with the SQL given. */
export function fixtureFolder(extras: { name: string; sql: string }[]): FixtureFolder {
  const dir = mkdtempSync(join(tmpdir(), "hg-migrations-"));
  cpSync(MIGRATIONS_DIR, dir, { recursive: true });
  const journalPath = join(dir, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: { idx: number; version: string; when: number; tag: string; breakpoints: boolean }[] };
  for (const extra of extras) {
    const last = journal.entries[journal.entries.length - 1]!;
    const idx = last.idx + 1;
    const tag = `${String(idx).padStart(4, "0")}_${extra.name}`;
    journal.entries.push({ idx, version: last.version, when: last.when + 1000, tag, breakpoints: true });
    writeFileSync(join(dir, `${tag}.sql`), extra.sql);
  }
  writeFileSync(journalPath, JSON.stringify(journal, null, 2));
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

/**
 * A copy of `source` whose journal keeps only the transactional migrations, which is all Drizzle's own migrate() can run.
 * Applying `source` afterwards continues from there, whatever concurrently migrations drizzle/ holds by then.
 */
export function transactionalOnly(source: string): FixtureFolder {
  const dir = mkdtempSync(join(tmpdir(), "hg-migrations-tx-"));
  cpSync(source, dir, { recursive: true });
  const journalPath = join(dir, "meta", "_journal.json");
  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as { entries: { tag: string }[] };
  journal.entries = journal.entries.filter((e) => parseHeader(readFileSync(join(dir, `${e.tag}.sql`), "utf8")).kind !== "concurrently");
  writeFileSync(journalPath, JSON.stringify(journal, null, 2));
  return { dir, remove: () => rmSync(dir, { recursive: true, force: true }) };
}
