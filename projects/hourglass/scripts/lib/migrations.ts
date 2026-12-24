// Drizzle migration history checks, run by `pnpm migrations`:
// - against the PR's target (origin/dev): the journal only appends, with migration numbers of its own;
// - against itself: every journal entry has its SQL file and snapshot, and every SQL file has an entry, in order;
// - against what production runs (origin/main): deployed SQL files and snapshots are unchanged;
// - pending SQL (not yet on origin/main) follows expand → migrate → contract: destructiveProblems.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { type DroppedColumn, type Statement, classifySql, parseHeader, uniqueIndexProblem } from "./migration-sql";

export type JournalEntry = { idx: number; version: string; when: number; tag: string; breakpoints: boolean };
export type Journal = { version: string; dialect: string; entries: JournalEntry[] };

export type JournalProblem =
  | { kind: "changed"; tag: string }
  | { kind: "removed"; tag: string }
  | { kind: "behind"; tags: string[]; own: string[] }
  | { kind: "duplicate-idx"; idx: number; tags: string[] }
  | { kind: "clash"; tag: string; otherTag: string }
  | { kind: "out-of-order"; tag: string; position: number }
  | { kind: "missing-file"; tag: string; file: string }
  | { kind: "orphan-sql"; file: string }
  | { kind: "deployed-edit"; tag: string; file: string; deleted: boolean };

export const JOURNAL_PATH = "drizzle/meta/_journal.json";
export const EMPTY_JOURNAL: Journal = { version: "7", dialect: "postgresql", entries: [] };

/** "0002_time_entries" → "0002". Drizzle names the migration file and its snapshot by this number. */
export function migrationNumber(tag: string): string {
  return tag.split("_")[0] ?? tag;
}

function sameEntry(a: JournalEntry, b: JournalEntry): boolean {
  return a.idx === b.idx && a.version === b.version && a.when === b.when && a.tag === b.tag && a.breakpoints === b.breakpoints;
}

/**
 * Pure: what `branch` adds to `base`, and every way merging it into `base` breaks the append-only history.
 * `forkPoint` is the journal where the branch left `base` (default: `base` itself). A base entry missing from the
 * branch was removed if the fork point had it; otherwise `base` gained it later, which only matters when the branch
 * adds migrations of its own (they were generated without it).
 */
export function compareJournals(
  base: Journal,
  branch: Journal,
  forkPoint: Journal = base,
): { added: JournalEntry[]; problems: JournalProblem[] } {
  const problems: JournalProblem[] = [];
  const branchByTag = new Map(branch.entries.map((e) => [e.tag, e]));
  const forkTags = new Set(forkPoint.entries.map((e) => e.tag));
  const behind: string[] = [];
  base.entries.forEach((b, i) => {
    const mine = branchByTag.get(b.tag);
    if (!mine) {
      if (forkTags.has(b.tag)) problems.push({ kind: "removed", tag: b.tag });
      else behind.push(b.tag);
    } else if (!sameEntry(mine, b) || branch.entries[i]?.tag !== b.tag) problems.push({ kind: "changed", tag: b.tag });
  });

  const byIdx = new Map<number, string[]>();
  for (const e of branch.entries) byIdx.set(e.idx, [...(byIdx.get(e.idx) ?? []), e.tag]);
  for (const [idx, tags] of byIdx) if (tags.length > 1) problems.push({ kind: "duplicate-idx", idx, tags });

  const baseTags = new Set(base.entries.map((e) => e.tag));
  const added = branch.entries.filter((e) => !baseTags.has(e.tag));
  const numberOwner = new Map(base.entries.map((e) => [migrationNumber(e.tag), e.tag]));
  for (const e of added) {
    const n = migrationNumber(e.tag);
    const other = numberOwner.get(n);
    if (other) problems.push({ kind: "clash", tag: e.tag, otherTag: other });
    else numberOwner.set(n, e.tag);
  }
  if (behind.length && added.length) problems.push({ kind: "behind", tags: behind, own: added.map((e) => e.tag) });
  return { added, problems };
}

/** Pure: the journal against the files in drizzle/ (paths relative to it, e.g. "0001_x.sql", "meta/0001_snapshot.json"). */
export function compareJournalToFiles(journal: Journal, files: readonly string[]): JournalProblem[] {
  const problems: JournalProblem[] = [];
  const present = new Set(files);
  let previous = -1;
  journal.entries.forEach((e, i) => {
    const n = Number(migrationNumber(e.tag));
    if (e.idx !== i || !(n > previous)) problems.push({ kind: "out-of-order", tag: e.tag, position: i });
    previous = Math.max(previous, n);
    for (const file of migrationFiles(e.tag)) if (!present.has(file)) problems.push({ kind: "missing-file", tag: e.tag, file });
  });
  const tags = new Set(journal.entries.map((e) => `${e.tag}.sql`));
  for (const file of files) if (!file.includes("/") && file.endsWith(".sql") && !tags.has(file)) problems.push({ kind: "orphan-sql", file });
  return problems;
}

/** The files drizzle writes for one migration, relative to drizzle/. */
export function migrationFiles(tag: string): [string, string] {
  return [`${tag}.sql`, `meta/${migrationNumber(tag)}_snapshot.json`];
}

const REBASE_FIX = "run `pnpm db:rebase-migration`";

/** One line per problem, each ending in the fix. `base` is the PR target, `deployed` what production runs. */
export function describeProblem(p: JournalProblem, base: string, deployed = "origin/main"): string {
  switch (p.kind) {
    case "changed":
      return `${p.tag} is on ${base} but this branch's journal changed or moved it; ${REBASE_FIX}`;
    case "removed":
      return `${p.tag} is on ${base} but missing from this branch's journal; ${REBASE_FIX}`;
    case "behind":
      return `${base} gained ${p.tags.join(", ")} after this branch generated ${p.own.join(", ")}; merge ${base} into this branch, then ${REBASE_FIX}`;
    case "duplicate-idx":
      return `idx ${p.idx} is used by ${p.tags.join(" and ")}; ${REBASE_FIX}`;
    case "clash":
      return `${p.tag} reuses migration number ${migrationNumber(p.tag)}, which ${p.otherTag} already has on ${base}; ${REBASE_FIX}`;
    case "out-of-order":
      return `journal entry ${p.position} (${p.tag}) is out of order: idx must equal its position and numbers must increase; ${REBASE_FIX}`;
    case "missing-file":
      return `journal entry ${p.tag} has no drizzle/${p.file}; restore the file, or drop the entry and rerun \`pnpm db:generate\``;
    case "orphan-sql":
      return `drizzle/${p.file} has no journal entry, so it would never run; delete it and generate migrations with \`pnpm db:generate\``;
    case "deployed-edit":
      return `migration ${p.tag} is deployed (on ${deployed}) but drizzle/${p.file} was ${p.deleted ? "deleted" : "edited"}; restore it with \`git checkout ${deployed} -- drizzle/${p.file}\` and add a new migration instead`;
  }
}

export function git(root: string, args: string[]): string {
  const r = spawnSync("git", args, { cwd: root, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr.trim()}`);
  return r.stdout;
}

function parseJournal(text: string, where: string): Journal {
  const j = JSON.parse(text) as Journal;
  if (!Array.isArray(j.entries)) throw new Error(`${where}: not a drizzle journal`);
  return j;
}

export function readJournal(root: string): Journal {
  const file = join(root, JOURNAL_PATH);
  return existsSync(file) ? parseJournal(readFileSync(file, "utf8"), file) : EMPTY_JOURNAL;
}

/** The journal at a git ref, or the empty journal when the ref has none yet. Throws if the ref doesn't exist. */
export function readJournalAt(root: string, ref: string): Journal {
  git(root, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]);
  const r = spawnSync("git", ["show", `${ref}:./${JOURNAL_PATH}`], { cwd: root, encoding: "utf8" });
  return r.status === 0 ? parseJournal(r.stdout, `${ref}:${JOURNAL_PATH}`) : EMPTY_JOURNAL;
}

function filesAt(root: string, ref: string, dir: string): string[] {
  const prefix = git(root, ["rev-parse", "--show-prefix"]).trim();
  return git(root, ["ls-tree", "-r", "--name-only", ref, "--", `./${dir}`])
    .split("\n")
    .filter(Boolean)
    .map((p) => (prefix && p.startsWith(prefix) ? p.slice(prefix.length) : p));
}

export type RebasePlan = { own: JournalEntry[]; deletes: string[]; restores: string[]; name: string };
export type PlanResult = { kind: "noop" } | { kind: "refuse"; reason: string } | { kind: "plan"; plan: RebasePlan };

/**
 * Works out how to put this branch's migrations back on top of `base`, which must already be merged into HEAD: delete the files of the journal entries the
 * branch added, restore every drizzle/ file from `base`, then regenerate them as one migration. Refuses when a named
 * tag is on `base` (or names only some of the branch's migrations), when a file it would delete exists on `base`, or
 * when drizzle/ has uncommitted changes. A journal that already extends `base` is a no-op.
 */
export function planRebase(root: string, base: string, onlyTags: string[] = []): PlanResult {
  const baseJournal = readJournalAt(root, base);
  const branch = readJournal(root);
  if (spawnSync("git", ["merge-base", "--is-ancestor", base, "HEAD"], { cwd: root }).status !== 0) {
    return { kind: "refuse", reason: `${base} isn't merged into this branch yet; run \`git merge ${base}\` first, then rerun` };
  }
  const baseTags = new Set(baseJournal.entries.map((e) => e.tag));

  const onBase = onlyTags.filter((t) => baseTags.has(t));
  if (onBase.length) return { kind: "refuse", reason: `${onBase.join(", ")} is on ${base}; only this branch's own migrations can be regenerated` };
  const unknown = onlyTags.filter((t) => !branch.entries.some((e) => e.tag === t));
  if (unknown.length) return { kind: "refuse", reason: `${unknown.join(", ")} is not in this branch's journal` };

  const { problems, added } = compareJournals(baseJournal, branch);
  if (!onlyTags.length && problems.length === 0) return { kind: "noop" };

  const dirty = git(root, ["status", "--porcelain", "--", "./drizzle"]).trim();
  if (dirty) return { kind: "refuse", reason: `drizzle/ has uncommitted changes; commit them first:\n${dirty}` };

  // Restoring base's journal drops every entry the branch added, so they are regenerated together.
  const own = added;
  const skipped = own.filter((e) => onlyTags.length && !onlyTags.includes(e.tag)).map((e) => e.tag);
  if (skipped.length) return { kind: "refuse", reason: `regenerating also replaces ${skipped.join(", ")}; name every one of this branch's migrations, or none` };
  const baseFiles = new Set(filesAt(root, base, "drizzle"));
  const deletes: string[] = [];
  for (const e of own) {
    for (const file of [`drizzle/${e.tag}.sql`, `drizzle/meta/${migrationNumber(e.tag)}_snapshot.json`]) {
      if (baseFiles.has(file)) continue; // restored from base below instead of deleted
      if (existsSync(join(root, file))) deletes.push(file);
    }
  }
  const sqlOnBase = own.map((e) => `drizzle/${e.tag}.sql`).filter((f) => baseFiles.has(f));
  if (sqlOnBase.length) return { kind: "refuse", reason: `${sqlOnBase.join(", ")} exists on ${base}; refusing to touch it` };

  const name = own[0]?.tag.split("_").slice(1).join("_") || "migration";
  return { kind: "plan", plan: { own, deletes, restores: [...baseFiles], name } };
}

/** Applies a plan, then calls `generate(name)` to write the regenerated migration. */
export function applyRebase(root: string, base: string, plan: RebasePlan, generate: (name: string) => void): void {
  for (const file of plan.deletes) rmSync(join(root, file));
  if (plan.restores.length) git(root, ["checkout", base, "--", ...plan.restores.map((f) => `./${f}`)]);
  else rmSync(join(root, JOURNAL_PATH), { force: true });
  generate(plan.name);
}

/** Every file under drizzle/ in the working tree, relative to it. */
export function drizzleFiles(root: string): string[] {
  const dir = join(root, "drizzle");
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => join(d.parentPath, d.name).slice(dir.length + 1));
}

/** Deployed migrations (journal entries at `deployed`) whose SQL file or snapshot differs in the working tree. */
export function deployedEdits(root: string, deployed: string): JournalProblem[] {
  const problems: JournalProblem[] = [];
  for (const e of readJournalAt(root, deployed).entries) {
    for (const file of migrationFiles(e.tag)) {
      const path = `./drizzle/${file}`;
      if (spawnSync("git", ["cat-file", "-e", `${deployed}:${path}`], { cwd: root }).status !== 0) continue;
      const diff = spawnSync("git", ["diff", "--quiet", deployed, "--", path], { cwd: root });
      if (diff.status === 0) continue;
      if (diff.status !== 1) throw new Error(`git diff ${deployed} -- ${path} failed: ${diff.stderr}`);
      problems.push({ kind: "deployed-edit", tag: e.tag, file, deleted: !existsSync(join(root, "drizzle", file)) });
    }
  }
  return problems;
}

export type CheckResult = { added: JournalEntry[]; problems: string[] };

/** All three checks; `problems` holds one described line per distinct problem. */
export function checkMigrations(root: string, { base, deployed }: { base: string; deployed: string }): CheckResult {
  const branch = readJournal(root);
  const forkPoint = git(root, ["merge-base", "HEAD", base]).trim();
  const { added, problems } = compareJournals(readJournalAt(root, base), branch, readJournalAt(root, forkPoint));
  const all = [...problems, ...compareJournalToFiles(branch, drizzleFiles(root)), ...deployedEdits(root, deployed)];
  return { added, problems: [...new Set(all.map((p) => describeProblem(p, base, deployed)))] };
}

/** Whether `name` appears as a whole word in `src/` at `ref` (undefined: the working tree). */
function srcMentions(root: string, name: string, ref?: string): boolean {
  const r = spawnSync("git", ["grep", "-q", "-w", "-F", "-e", name, ...(ref ? [ref] : []), "--", "./src"], { cwd: root });
  if (r.status !== 0 && r.status !== 1) throw new Error(`git grep ${name} ${ref ?? ""} failed: ${r.stderr}`);
  return r.status === 0;
}

type SnapshotTable = { columns?: Record<string, { primaryKey?: boolean }>; compositePrimaryKeys?: Record<string, { columns?: string[] }> };

/** The PK columns of `table` (public schema) in a drizzle v7 snapshot, or null when the table or its PK is absent. */
export function primaryKeyFromSnapshot(snapshot: unknown, table: string): string[] | null {
  const t = (snapshot as { tables?: Record<string, SnapshotTable> } | null)?.tables?.[`public.${table}`];
  if (!t) return null;
  const composite = Object.values(t.compositePrimaryKeys ?? {}).flatMap((k) => k.columns ?? []);
  const single = Object.entries(t.columns ?? {}).filter(([, c]) => c.primaryKey).map(([name]) => name);
  const pk = composite.length ? composite : single;
  return pk.length ? pk : null;
}

/** The drizzle snapshot of migration `tag` at `ref` (undefined: the working tree), or null when it is missing or not JSON. */
function readSnapshot(root: string, tag: string, ref?: string): unknown {
  const path = `drizzle/${migrationFiles(tag)[1]}`;
  try {
    return JSON.parse(ref ? git(root, ["show", `${ref}:./${path}`]) : readFileSync(join(root, path), "utf8"));
  } catch {
    return null;
  }
}

function snapshotPrimaryKey(root: string, tag: string): (table: string) => string[] | null {
  // compareJournalToFiles reports a missing snapshot; without one a UNIQUE index has no PK to be judged against
  const snapshot = readSnapshot(root, tag);
  return (table) => primaryKeyFromSnapshot(snapshot, table);
}

/** Why the latest snapshot at `ref` can't vouch that the column has left its table, or null when it can. */
function snapshotObjection(root: string, { schema, table, column }: DroppedColumn, ref?: string): string | null {
  const last = (ref ? readJournalAt(root, ref) : readJournal(root)).entries.at(-1);
  const snapshot = last ? (readSnapshot(root, last.tag, ref) as { tables?: Record<string, SnapshotTable> } | null) : null;
  if (!snapshot?.tables) return "the latest drizzle snapshot can't be read";
  // A table the snapshot doesn't list (renamed, another schema, another spelling) proves nothing about its columns.
  const columns = snapshot.tables[`${schema}.${table}`]?.columns;
  if (!columns) return `the latest drizzle snapshot doesn't list ${schema}.${table}`;
  return Object.hasOwn(columns, column) ? `the latest drizzle snapshot still has ${table}.${column}` : null;
}

/**
 * The files under `src/` at `ref` (undefined: the working tree, untracked files too) that hold both words. Any letter
 * case counts, because SQL reads an unquoted name in any.
 */
function srcFilesWithBoth(root: string, a: string, b: string, ref?: string): string[] {
  const where = ref ? [ref] : [];
  const r = spawnSync("git", ["grep", "-l", "-i", "-w", "-F", "--all-match", ...(ref ? [] : ["--untracked"]), "-e", a, "-e", b, ...where, "--", "./src"], { cwd: root, encoding: "utf8" });
  if (r.status !== 0 && r.status !== 1) throw new Error(`git grep ${a} ${b} ${ref ?? ""} failed: ${r.stderr}`);
  return r.stdout.split("\n").filter(Boolean).map((line) => (ref ? line.slice(ref.length + 1) : line));
}

/**
 * A dropped column whose name is still a word under `src/` may be another table's. Why this one may still be in use, at
 * this branch or at `deployed`, or null when neither declares it and no file names it together with its table.
 */
function columnObjection(root: string, deployed: string, dropped: DroppedColumn): string | null {
  const { table, column } = dropped;
  if (![table, column].every((name) => /^[a-z_]\w*$/i.test(name))) return "only names of letters, digits and _ can be searched for";
  for (const ref of [undefined, deployed]) {
    const at = `at ${ref ?? "this branch"}`;
    const declared = snapshotObjection(root, dropped, ref);
    if (declared) return `${at}, ${declared}`;
    const [file] = srcFilesWithBoth(root, table, column, ref);
    if (file) return `${at}, ${file} names both \`${table}\` and \`${column}\``;
  }
  return null;
}

/** What the `-- concurrently:` kind demands of its file: one CREATE [UNIQUE] INDEX CONCURRENTLY IF NOT EXISTS; UNIQUE only over the PK. */
function concurrentlyShape(statements: Statement[], primaryKey: (table: string) => string[] | null): string[] {
  const [only] = statements;
  if (statements.length !== 1 || !only) return [`a \`-- concurrently:\` migration holds exactly one statement, a CREATE INDEX CONCURRENTLY (found ${statements.length}); move the rest to its own migration`];
  if (only.verdict !== "concurrently" || !only.index) return [`a \`-- concurrently:\` migration holds a CREATE INDEX CONCURRENTLY, not ${only.node}`];
  const problems: string[] = [];
  if (!only.index.ifNotExists) problems.push(`write CREATE INDEX CONCURRENTLY IF NOT EXISTS "${only.index.name}": a retry after a crash must find the finished build`);
  const unique = uniqueIndexProblem(only.index, primaryKey(only.index.table));
  if (unique) problems.push(unique);
  if (!only.index.name) problems.push("name the index explicitly");
  return problems;
}

const SPLIT = "split it: expand now, contract in a later deploy (docs/schema-contract.md)";

/**
 * Expand → migrate → contract, for every migration production hasn't run yet (not in `deployed`'s journal):
 * statements the old app can't survive need a `-- contract:` header whose dropped and renamed names nothing in `src/`
 * reads, at this branch or at `deployed` (a dropped column: columnObjection); row rewrites need a `-- backfill:`
 * migration of their own.
 */
export async function destructiveProblems(root: string, deployed: string): Promise<string[]> {
  const deployedTags = new Set(readJournalAt(root, deployed).entries.map((e) => e.tag));
  const problems: string[] = [];
  for (const e of readJournal(root).entries.filter((e) => !deployedTags.has(e.tag))) {
    const file = `drizzle/${e.tag}.sql`;
    if (!existsSync(join(root, file))) continue; // compareJournalToFiles reports it
    const sql = readFileSync(join(root, file), "utf8");
    const header = parseHeader(sql);
    const say = (s: { text: string } | null, msg: string) => problems.push(`${file}: ${s ? `\`${s.text.slice(0, 80)}\`: ` : ""}${msg}`);
    let statements: Statement[];
    try {
      statements = await classifySql(sql);
    } catch (err) {
      say(null, `Postgres can't parse it (${err instanceof Error ? err.message : err})`);
      continue;
    }
    if (header.kind === "malformed") say(null, `malformed header \`${header.line}\`; write \`-- contract: CLK-NN expands-in: <deployed migration tag>\`, \`-- backfill: CLK-NN\` or \`-- concurrently: CLK-NN\``);
    if (header.kind === "concurrently") for (const m of concurrentlyShape(statements, snapshotPrimaryKey(root, e.tag))) say(null, m);
    if (header.kind === "contract" && statements.some((s) => s.verdict === "contract")) {
      const expandsIn = header.expandsIn.replace(/\.sql$/, "");
      if (!deployedTags.has(expandsIn)) say(null, `contract expands-in ${header.expandsIn} is not deployed (not in ${deployed}'s journal); the expand must ship first`);
    }
    for (const s of statements) {
      if (s.verdict === "never") say(s, `${s.why}; refused even with a header`);
      else if (s.verdict === "blocking") say(s, `${s.why}; write \`CREATE INDEX CONCURRENTLY IF NOT EXISTS "${s.index?.name}"\` alone in a migration headed \`-- concurrently: CLK-NN\` (docs/schema-contract.md)`);
      else if (s.verdict === "concurrently" && header.kind !== "concurrently") say(s, "CREATE INDEX CONCURRENTLY can't run in the migrator's transaction and needs the `-- concurrently: CLK-NN` header");
      else if (s.verdict === "contract" && header.kind !== "contract") say(s, `${s.why}: the running app may still need it; ${SPLIT}, and mark the contract with \`-- contract: CLK-NN expands-in: <tag>\``);
      else if (s.verdict === "contract") {
        for (const name of s.names) {
          const at = [srcMentions(root, name) && "this branch", srcMentions(root, name, deployed) && deployed].filter(Boolean);
          if (!at.length) continue;
          // Only a name the statement gets from dropped columns alone is judged column by column: a constraint of the
          // same name keeps the plain answer.
          const dropped = s.columns?.filter((c) => c.column === name) ?? [];
          const columnsOnly = dropped.length > 0 && dropped.length === s.names.filter((n) => n === name).length;
          const objections = columnsOnly ? dropped.map((c) => columnObjection(root, deployed, c)) : [];
          if (columnsOnly && objections.every((o) => o === null)) continue;
          const why = objections.filter(Boolean).map((o) => ` (as a dropped column: ${o})`).join("");
          say(s, `\`${name}\` is still referenced under src/ at ${at.join(" and ")}; contract only once no deployed or new code reads it${why}`);
        }
      } else if (s.verdict === "backfill" && header.kind !== "backfill") say(s, `${s.why} rewrites existing rows; ship it as its own migration with \`-- backfill: CLK-NN\``);
      else if (s.verdict !== "backfill" && header.kind === "backfill") say(s, `a backfill migration holds only UPDATE … WHERE / INSERT … ON CONFLICT DO UPDATE; move ${s.node} to its own migration`);
    }
  }
  return problems;
}
