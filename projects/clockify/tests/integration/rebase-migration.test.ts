// db:rebase-migration on a throwaway git repo with real drizzle-kit migrations: main with 0000 and 0001, a branch
// with its own 0002, and main gaining a different 0002 that the branch merges in.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyRebase, compareJournals, git, planRebase, readJournal, readJournalAt } from "../../scripts/lib/migrations";
import { PROJECT_ROOT } from "../../scripts/lib/env";

const DRIZZLE_KIT = join(PROJECT_ROOT, "node_modules", ".bin", "drizzle-kit");
let repo: string;

function table(name: string) {
  return `export const ${name} = pgTable("${name}", { id: text("id").primaryKey() });\n`;
}
function writeSchema(tables: string[]) {
  writeFileSync(join(repo, "schema.ts"), `import { pgTable, text } from "drizzle-orm/pg-core";\n${tables.map(table).join("")}`);
}
function generate(name: string) {
  const r = spawnSync(DRIZZLE_KIT, ["generate", "--name", name], { cwd: repo, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`drizzle-kit generate failed: ${r.stdout}${r.stderr}`);
}
function commit(message: string) {
  git(repo, ["add", "-A"]);
  git(repo, ["commit", "-q", "-m", message]);
}
const tags = () => readJournal(repo).entries.map((e) => e.tag);
const status = () => git(repo, ["status", "--porcelain"]);

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), "rebase-migration-"));
  git(repo, ["init", "-q", "-b", "main"]);
  git(repo, ["config", "user.email", "test@example.test"]);
  git(repo, ["config", "user.name", "test"]);
  symlinkSync(join(PROJECT_ROOT, "node_modules"), join(repo, "node_modules"));
  writeFileSync(join(repo, ".gitignore"), "node_modules\n");
  writeFileSync(
    join(repo, "drizzle.config.ts"),
    `import { defineConfig } from "drizzle-kit";\nexport default defineConfig({ dialect: "postgresql", schema: "./schema.ts", out: "./drizzle" });\n`,
  );
  writeSchema(["app_meta"]);
  generate("init");
  writeSchema(["app_meta", "workspaces"]);
  generate("workspaces");
  commit("main: 0000, 0001");

  git(repo, ["switch", "-q", "-c", "feature"]);
  writeSchema(["app_meta", "workspaces", "time_entries"]);
  generate("time_entries");
  commit("feature: 0002_time_entries");

  git(repo, ["switch", "-q", "main"]);
  writeSchema(["app_meta", "workspaces", "clients"]);
  generate("clients");
  commit("main: 0002_clients");

  // The feature branch merges main and keeps its own drizzle files where they conflict, as a hurried merge does.
  git(repo, ["switch", "-q", "feature"]);
  git(repo, ["merge", "-q", "-X", "ours", "main", "-m", "merge main"]);
  writeSchema(["app_meta", "workspaces", "clients", "time_entries"]);
  commit("schema has both tables");
}, 60_000);

afterAll(() => {
  if (repo) rmSync(repo, { recursive: true, force: true });
});

describe("db:rebase-migration on a fixture repo", () => {
  it("starts from a broken history: main's 0002 lost from the journal and the number reused", () => {
    expect(tags()).toEqual(["0000_init", "0001_workspaces", "0002_time_entries"]);
    const { problems } = compareJournals(readJournalAt(repo, "main"), readJournal(repo));
    expect(problems).toEqual([
      { kind: "removed", tag: "0002_clients" },
      { kind: "clash", tag: "0002_time_entries", otherTag: "0002_clients" },
    ]);
  });

  it("refuses, changing nothing, when asked to regenerate a migration that is on main", () => {
    const before = git(repo, ["rev-parse", "HEAD"]) + status();
    expect(planRebase(repo, "main", ["0001_workspaces"])).toMatchObject({ kind: "refuse" });
    expect(git(repo, ["rev-parse", "HEAD"]) + status()).toBe(before);
  });

  it("refuses while drizzle/ has uncommitted changes", () => {
    writeFileSync(join(repo, "drizzle", "scratch.sql"), "select 1;");
    expect(planRebase(repo, "main")).toMatchObject({ kind: "refuse", reason: expect.stringContaining("uncommitted") });
    rmSync(join(repo, "drizzle", "scratch.sql"));
  });

  it("regenerates the branch's migration as 0003 on top of main, leaving main's files untouched", () => {
    const result = planRebase(repo, "main");
    if (result.kind !== "plan") throw new Error(`expected a plan, got ${JSON.stringify(result)}`);
    expect(result.plan.deletes).toEqual(["drizzle/0002_time_entries.sql"]);
    applyRebase(repo, "main", result.plan, generate);

    expect(tags()).toEqual(["0000_init", "0001_workspaces", "0002_clients", "0003_time_entries"]);
    expect(compareJournals(readJournalAt(repo, "main"), readJournal(repo)).problems).toEqual([]);
    // Of main's drizzle/ files only the journal differs (it gained 0003); the new 0003 files are untracked so far.
    expect(git(repo, ["diff", "--name-only", "main", "--", "drizzle"]).trim()).toBe("drizzle/meta/_journal.json");
    const sql = readFileSync(join(repo, "drizzle", "0003_time_entries.sql"), "utf8");
    expect(sql).toContain('CREATE TABLE "time_entries"');
    expect(sql).not.toContain('"clients"');
    expect(readdirSync(join(repo, "drizzle"))).not.toContain("0002_time_entries.sql");
  });

  it("is idempotent: once the journal extends main there is nothing to do", () => {
    commit("regenerated");
    const before = git(repo, ["rev-parse", "HEAD"]);
    expect(planRebase(repo, "main")).toEqual({ kind: "noop" });
    expect(git(repo, ["rev-parse", "HEAD"])).toBe(before);
    expect(status()).toBe("");
  });
});
