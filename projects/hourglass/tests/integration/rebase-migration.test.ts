// db:rebase-migration on a throwaway git repo with real drizzle-kit migrations: main with 0000 and 0001, a branch
// with its own 0002, and main gaining a different 0002 that the branch merges in.
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { applyRebase, compareJournals, planRebase, readJournal, readJournalAt } from "../../scripts/lib/migrations";
import { createDrizzleRepo, type DrizzleRepo } from "./helpers/drizzle-repo";

let r: DrizzleRepo;
let repo: string;
const tags = () => r.tags();
const status = () => r.git("status", "--porcelain");
const generate = (name: string) => r.generate(name);

beforeAll(() => {
  r = createDrizzleRepo("rebase-migration");
  repo = r.root;
  r.writeSchema(["app_meta"]);
  r.generate("init");
  r.writeSchema(["app_meta", "workspaces"]);
  r.generate("workspaces");
  r.commit("main: 0000, 0001");

  r.git("switch", "-q", "-c", "feature");
  r.writeSchema(["app_meta", "workspaces", "time_entries"]);
  r.generate("time_entries");
  r.commit("feature: 0002_time_entries");

  r.git("switch", "-q", "main");
  r.writeSchema(["app_meta", "workspaces", "clients"]);
  r.generate("clients");
  r.commit("main: 0002_clients");

  // The feature branch merges main and keeps its own drizzle files where they conflict, as a hurried merge does.
  r.git("switch", "-q", "feature");
  r.git("merge", "-q", "-X", "ours", "main", "-m", "merge main");
  r.writeSchema(["app_meta", "workspaces", "clients", "time_entries"]);
  r.commit("schema has both tables");
}, 60_000);

afterAll(() => r?.remove());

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
    const before = r.git("rev-parse", "HEAD") + status();
    expect(planRebase(repo, "main", ["0001_workspaces"])).toMatchObject({ kind: "refuse" });
    expect(r.git("rev-parse", "HEAD") + status()).toBe(before);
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
    expect(r.git("diff", "--name-only", "main", "--", "drizzle").trim()).toBe("drizzle/meta/_journal.json");
    const sql = readFileSync(join(repo, "drizzle", "0003_time_entries.sql"), "utf8");
    expect(sql).toContain('CREATE TABLE "time_entries"');
    expect(sql).not.toContain('"clients"');
    expect(readdirSync(join(repo, "drizzle"))).not.toContain("0002_time_entries.sql");
  });

  it("is idempotent: once the journal extends main there is nothing to do", () => {
    r.commit("regenerated");
    const before = r.git("rev-parse", "HEAD");
    expect(planRebase(repo, "main")).toEqual({ kind: "noop" });
    expect(r.git("rev-parse", "HEAD")).toBe(before);
    expect(status()).toBe("");
  });
});
