// checkMigrations on a throwaway git repo: main runs in production (0000), dev is the PR target (0000 + 0001_a).
import { appendFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { applyRebase, checkMigrations, planRebase } from "../../scripts/lib/migrations";
import { createDrizzleRepo, type DrizzleRepo } from "./helpers/drizzle-repo";

let r: DrizzleRepo;
const refs = { base: "dev", deployed: "main" };
const check = () => checkMigrations(r.root, refs);

beforeAll(() => {
  r = createDrizzleRepo("check-migrations");
  r.writeSchema(["app_meta"]);
  r.generate("init");
  r.commit("main: 0000_init");

  r.git("switch", "-q", "-c", "dev");
  r.writeSchema(["app_meta", "a"]);
  r.generate("a");
  r.commit("dev: branch A merged its 0001_a");

  // Branch B started from main before A merged and made its own 0001.
  r.git("switch", "-q", "-c", "feature-b", "main");
  r.writeSchema(["app_meta", "b"]);
  r.generate("b");
  r.commit("feature-b: 0001_b");
}, 60_000);

afterAll(() => r?.remove());

describe("against the PR target (dev)", () => {
  it("fails when the branch's 0001 clashes with dev's 0001, naming the fix", () => {
    r.git("switch", "-q", "feature-b");
    const { problems } = check();
    expect(problems).toContain("0001_b reuses migration number 0001, which 0001_a already has on dev; run `pnpm db:rebase-migration`");
    expect(problems).toContain(
      "dev gained 0001_a after this branch generated 0001_b; merge dev into this branch, then run `pnpm db:rebase-migration`",
    );
  });

  it("db:rebase-migration refuses until dev is merged in", () => {
    expect(planRebase(r.root, "dev")).toMatchObject({ kind: "refuse", reason: expect.stringContaining("git merge dev") });
  });

  it("passes against main, which hasn't seen 0001_a (why the target must be dev)", () => {
    expect(checkMigrations(r.root, { base: "main", deployed: "main" }).problems).toEqual([]);
  });

  it("passes after db:rebase-migration moves 0001_b on top of dev as 0002_b", () => {
    r.git("merge", "-q", "-X", "ours", "dev", "-m", "merge dev");
    r.writeSchema(["app_meta", "a", "b"]);
    r.commit("schema has both");
    const plan = planRebase(r.root, "dev");
    if (plan.kind !== "plan") throw new Error(JSON.stringify(plan));
    applyRebase(r.root, "dev", plan.plan, r.generate);
    r.commit("regenerated");
    expect(r.tags()).toEqual(["0000_init", "0001_a", "0002_b"]);
    expect(check()).toMatchObject({ problems: [], added: [expect.objectContaining({ tag: "0002_b" })] });
  });
});

describe("a branch with no migrations of its own", () => {
  it("passes while dev moves ahead of it", () => {
    r.git("switch", "-q", "-c", "no-migrations", "main");
    expect(check()).toEqual({ added: [], problems: [] });
  });
});

describe("planted failures on a branch that otherwise passes", () => {
  beforeAll(() => {
    r.git("switch", "-q", "-c", "plants", "dev");
  });
  afterEach(() => {
    r.git("checkout", "-q", "--", ".");
    r.git("clean", "-q", "-fd", "--", "drizzle");
    expect(check().problems).toEqual([]);
  });

  it("an orphan SQL file with no journal entry fails", () => {
    writeFileSync(join(r.root, "drizzle", "0002_orphan.sql"), "CREATE TABLE orphan (id text);");
    expect(check().problems).toEqual([
      "drizzle/0002_orphan.sql has no journal entry, so it would never run; delete it and generate migrations with `pnpm db:generate`",
    ]);
  });

  it("a journal entry without its SQL file or snapshot fails", () => {
    rmSync(join(r.root, "drizzle", "0001_a.sql"));
    rmSync(join(r.root, "drizzle", "meta", "0001_snapshot.json"));
    expect(check().problems).toEqual([
      "journal entry 0001_a has no drizzle/0001_a.sql; restore the file, or drop the entry and rerun `pnpm db:generate`",
      "journal entry 0001_a has no drizzle/meta/0001_snapshot.json; restore the file, or drop the entry and rerun `pnpm db:generate`",
    ]);
  });

  it("editing a deployed migration fails", () => {
    appendFileSync(join(r.root, "drizzle", "0000_init.sql"), "\nALTER TABLE app_meta ADD COLUMN sneaky text;\n");
    expect(check().problems).toEqual([
      "migration 0000_init is deployed (on main) but drizzle/0000_init.sql was edited; restore it with `git checkout main -- drizzle/0000_init.sql` and add a new migration instead",
    ]);
  });

  it("an edit that is committed still fails", () => {
    appendFileSync(join(r.root, "drizzle", "0000_init.sql"), "\n-- harmless?\n");
    r.commit("edit a deployed migration");
    expect(check().problems).toHaveLength(1);
    r.git("reset", "-q", "--hard", "HEAD~1");
  });

  it("deleting a deployed migration fails", () => {
    rmSync(join(r.root, "drizzle", "0000_init.sql"));
    const { problems } = check();
    expect(problems).toContain(
      "migration 0000_init is deployed (on main) but drizzle/0000_init.sql was deleted; restore it with `git checkout main -- drizzle/0000_init.sql` and add a new migration instead",
    );
  });
});
