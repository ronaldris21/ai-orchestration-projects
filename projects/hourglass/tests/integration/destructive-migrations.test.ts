// CLK-52: pending migrations (not on the deployed ref) follow expand → migrate → contract. Real git repo, real SQL.
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { destructiveProblems, JOURNAL_PATH, readJournal } from "../../scripts/lib/migrations";
import { createDrizzleRepo, type DrizzleRepo } from "./helpers/drizzle-repo";

let r: DrizzleRepo;
const src = (text: string) => {
  mkdirSync(join(r.root, "src"), { recursive: true });
  writeFileSync(join(r.root, "src", "legacy.ts"), text);
};

beforeAll(() => {
  r = createDrizzleRepo("clk52-destructive");
  r.writeSchema(["legacy", "keeper"]);
  r.generate("init");
  src(`export const t = pgTable("legacy", {});\n`);
  r.commit("main: 0000_init, src reads legacy");
  r.git("switch", "-q", "-c", "feature");
});
afterAll(() => r.remove());
afterEach(() => {
  r.git("checkout", "-q", "main", "--", ".");
  r.git("clean", "-q", "-fd");
});

const snapshot = (root: string, n: number) => join(root, `drizzle/meta/000${n}_snapshot.json`);
/** Adds the next migration, `000N_plant`, with this SQL to the working tree's journal, as drizzle would. */
function plant(sql: string, repo = r) {
  const journal = readJournal(repo.root);
  const n = journal.entries.length;
  journal.entries.push({ idx: n, version: "7", when: Date.now(), tag: `000${n}_plant`, breakpoints: true });
  writeFileSync(join(repo.root, JOURNAL_PATH), JSON.stringify(journal, null, 2));
  writeFileSync(join(repo.root, "drizzle", `000${n}_plant.sql`), sql);
  copyFileSync(snapshot(repo.root, n - 1), snapshot(repo.root, n));
}
const tag0 = () => readJournal(r.root).entries[0]!.tag;
const check = () => destructiveProblems(r.root, "main");

describe("without a header", () => {
  it("a DROP fails, naming the split", async () => {
    plant(`DROP TABLE "keeper";`);
    const p = await check();
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/0001_plant\.sql: `DROP TABLE "keeper"`: DROP TABLE.*expand now, contract in a later deploy/);
  });
  it("an UPDATE fails, asking for a backfill migration", async () => {
    plant(`UPDATE "keeper" SET "id" = "id" WHERE "id" IS NULL;`);
    expect((await check()).join()).toMatch(/rewrites existing rows; ship it as its own migration with `-- backfill: CLK-NN`/);
  });
  it("expand-only SQL passes", async () => {
    plant(`CREATE TABLE "fresh" ("id" text PRIMARY KEY);--> statement-breakpoint\nALTER TABLE "keeper" ADD COLUMN "note" text;`);
    expect(await check()).toEqual([]);
  });
  it("migrations already deployed are not re-judged", async () => {
    expect(await check()).toEqual([]);
  });
});

describe("contract header", () => {
  it("passes when nothing in src/ reads the dropped table, here or deployed", async () => {
    plant(`-- contract: CLK-1 expands-in: ${tag0()}\nDROP TABLE "keeper";`);
    expect(await check()).toEqual([]);
  });
  it("fails while this branch's src/ still reads it", async () => {
    src(`export const t = pgTable("legacy", {});\n`);
    plant(`-- contract: CLK-1 expands-in: ${tag0()}\nDROP TABLE "legacy";`);
    expect((await check()).join()).toMatch(/`legacy` is still referenced under src\/ at this branch and main/);
  });
  it("fails while the deployed src/ reads it, even after this branch removed the read", async () => {
    src(`export const nothing = 1;\n`);
    plant(`-- contract: CLK-1 expands-in: ${tag0()}\nDROP TABLE "legacy";`);
    expect((await check()).join()).toMatch(/`legacy` is still referenced under src\/ at main;/);
  });
  it("fails when expands-in is not deployed", async () => {
    plant(`-- contract: CLK-1 expands-in: 0001_plant\nDROP TABLE "keeper";`);
    expect((await check()).join()).toMatch(/expands-in 0001_plant is not deployed/);
  });
  it.each([
    [`TRUNCATE "keeper";`, /TRUNCATE deletes every row; refused even with a header/],
    [`DO $$ BEGIN EXECUTE 'DROP TABLE keeper'; END $$;`, /DoStmt: the check can't see what it does; refused even with a header/],
    [`CALL wipe();`, /CallStmt.*refused even with a header/],
    [`UPDATE "keeper" SET "id" = "id" WHERE "id" IS NULL;`, /rewrites existing rows/],
  ])("still refuses %s", async (sql, msg) => {
    plant(`-- contract: CLK-1 expands-in: ${tag0()}\n${sql}`);
    expect((await check()).join()).toMatch(msg);
  });
});

describe("backfill header", () => {
  it("passes an UPDATE with a WHERE", async () => {
    plant(`-- backfill: CLK-1\nUPDATE "keeper" SET "id" = lower("id") WHERE "id" <> lower("id");`);
    expect(await check()).toEqual([]);
  });
  it.each([
    [`UPDATE "keeper" SET "id" = lower("id");`, /UPDATE without WHERE: not idempotent; refused even with a header/],
    [`DELETE FROM "keeper" WHERE "id" = 'x';`, /DeleteStmt deletes or rewrites rows; refused even with a header/],
    [`UPDATE "keeper" SET "id" = "id" WHERE "id" IS NULL;--> statement-breakpoint\nALTER TABLE "keeper" ADD COLUMN "n" int;`, /a backfill migration holds only .*move AlterTableStmt to its own migration/],
  ])("refuses %s", async (sql, msg) => {
    plant(`-- backfill: CLK-1\n${sql}`);
    expect((await check()).join()).toMatch(msg);
  });
});

it("unparsable SQL fails", async () => {
  plant(`ALTER TABLE "keeper" DROPP COLUMN "x";`);
  expect((await check()).join()).toMatch(/Postgres can't parse it/);
});

it("a malformed header fails", async () => {
  plant(`-- contract: CLK-1\nDROP TABLE "keeper";`);
  expect((await check()).join()).toMatch(/malformed header `-- contract: CLK-1`/);
});

describe("indexes on an existing table (CLK-70)", () => {
  const CIC = `CREATE INDEX CONCURRENTLY IF NOT EXISTS "keeper_id_idx" ON "keeper" ("id");`;
  it("a plain CREATE INDEX is refused, naming the concurrently kind", async () => {
    plant(`CREATE INDEX "keeper_id_idx" ON "keeper" ("id");`);
    expect((await check()).join()).toMatch(/blocks writes on "keeper".*CREATE INDEX CONCURRENTLY IF NOT EXISTS.*-- concurrently: CLK-NN/);
  });
  it("a plain CREATE INDEX on a table created in the same migration passes", async () => {
    plant(`CREATE TABLE "fresh" ("id" text PRIMARY KEY);--> statement-breakpoint\nCREATE INDEX "fresh_id_idx" ON "fresh" ("id");`);
    expect(await check()).toEqual([]);
  });
  it("a lone CREATE INDEX CONCURRENTLY IF NOT EXISTS under the header passes", async () => {
    plant(`-- concurrently: CLK-70\n${CIC}`);
    expect(await check()).toEqual([]);
  });
  const UNIQUE = (on: string) => `-- concurrently: CLK-132\nCREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "keeper_uid" ON "keeper" (${on});`;
  it("a UNIQUE index over the primary key (read from the migration's snapshot) passes", async () => {
    plant(UNIQUE('"id"'));
    expect(await check()).toEqual([]);
  });
  it.each([
    ["a UNIQUE index without the primary key", UNIQUE('"note"'), /must include primary key column\(s\) id/],
    ["a UNIQUE index over an expression of the primary key", UNIQUE('lower("id")'), /must include primary key column\(s\) id as bare columns/],
    ["a partial UNIQUE index", `${UNIQUE('"id"').slice(0, -1)} WHERE "id" IS NOT NULL;`, /partial \(WHERE\)/],
    ["a UNIQUE index on a table the snapshot lacks", UNIQUE('"id"').replace('"keeper"', '"ghost"'), /ghost has no primary key/],
  ])("refuses %s", async (_name, sql, msg) => {
    plant(sql);
    expect((await check()).join()).toMatch(msg);
  });
  it("refuses a UNIQUE index when the migration has no snapshot", async () => {
    plant(UNIQUE('"id"'));
    rmSync(join(r.root, "drizzle/meta/0001_snapshot.json"));
    expect((await check()).join()).toMatch(/keeper has no primary key/);
  });
  it.each([
    ["CONCURRENTLY without the header", CIC, /needs the `-- concurrently: CLK-NN` header/],
    ["the header with two statements", `-- concurrently: CLK-70\n${CIC}--> statement-breakpoint\nCREATE INDEX CONCURRENTLY IF NOT EXISTS "k2" ON "keeper" ("id");`, /exactly one statement/],
    ["the header without IF NOT EXISTS", `-- concurrently: CLK-70\nCREATE INDEX CONCURRENTLY "keeper_id_idx" ON "keeper" ("id");`, /IF NOT EXISTS/],
    ["the header over other SQL", `-- concurrently: CLK-70\nALTER TABLE "keeper" ADD COLUMN "n" int;`, /exactly one statement|CREATE INDEX CONCURRENTLY/],
    ["a malformed header", `-- concurrently CLK-70\n${CIC}`, /malformed header `-- concurrently CLK-70`/],
  ])("refuses %s", async (_name, sql, msg) => {
    plant(sql);
    expect((await check()).join()).toMatch(msg);
  });
});

// CLK-360: `keeper.name` left the schema on main (0001); its name is still a word under src/, as `other`'s column.
describe("DROP COLUMN whose name is still used elsewhere (CLK-360)", () => {
  let c: DrizzleRepo;
  const file = (path: string, text: string) => writeFileSync(join(c.root, path), text);
  const schema = (tables: Record<string, string[]>) =>
    file(
      "schema.ts",
      `import { pgTable, text } from "drizzle-orm/pg-core";\n` +
        Object.entries(tables)
          .map(([t, cols]) => `export const ${t} = pgTable("${t}", { id: text("id").primaryKey()${cols.map((n) => `, ${n}: text("${n}")`).join("")} });\n`)
          .join(""),
    );
  /** A ref that production could run: main plus one change. */
  const deployedWith = (ref: string, change: () => void) => {
    c.git("switch", "-q", "-c", ref, "main");
    change();
    c.commit(ref);
    c.git("switch", "-q", "main");
  };

  beforeAll(() => {
    c = createDrizzleRepo("clk360-columns");
    mkdirSync(join(c.root, "src"));
    schema({ keeper: ["name", "note", "title"], other: ["name"] });
    c.generate("init");
    file("src/people.ts", `export const person = { name: "", note: "", title: "", label: "full name" };\n`);
    file("src/other.ts", `export const q = "select name from other";\n`);
    c.commit("keeper declares name and note");
    c.git("tag", "declared");
    schema({ keeper: ["title"], other: ["name"] });
    c.generate("expand");
    file(`drizzle/${c.tags()[1]}.sql`, `ALTER TABLE "keeper" ALTER COLUMN "title" DROP NOT NULL;`);
    c.commit("main: the schema no longer declares keeper.name and keeper.note");
    deployedWith("used", () => file("src/query.ts", `export const q = "select name from keeper";\n`));
    deployedWith("no-snapshot", () => rmSync(snapshot(c.root, 1)));
    deployedWith("broken-snapshot", () => writeFileSync(snapshot(c.root, 1), "{"));
    c.git("switch", "-q", "-c", "feature");
  });
  afterAll(() => c.remove());
  afterEach(() => {
    c.git("checkout", "-q", "main", "--", ".");
    c.git("clean", "-q", "-fd");
  });

  const alter = (cmds: string, table = `"keeper"`) => plant(`-- contract: CLK-2 expands-in: ${c.tags()[0]}\nALTER TABLE ${table} ${cmds};`, c);
  const problems = async (deployed = "main") => (await destructiveProblems(c.root, deployed)).join("\n");

  it.each([
    [`"keeper"`, `DROP COLUMN "name"`],
    [`public.keeper`, `DROP name`],
    [`"public"."keeper"`, `DROP COLUMN IF EXISTS "name"`],
    [`"keeper"`, `DROP COLUMN "name", DROP COLUMN "note"`],
  ])("passes on %s: %s", async (table, cmds) => {
    alter(cmds, table);
    expect(await problems()).toBe("");
  });

  it("still refuses the column of that name in the table that declares it", async () => {
    alter(`DROP COLUMN "name"`, `"other"`);
    expect(await problems()).toContain("at this branch, the latest drizzle snapshot still has other.name");
  });
  it("judges each column of one statement on its own", async () => {
    alter(`DROP COLUMN "name", DROP COLUMN "title"`);
    const p = await destructiveProblems(c.root, "main");
    expect(p).toHaveLength(1);
    expect(p[0]).toMatch(/`title` is still referenced .*still has keeper\.title/);
  });
  it("refuses while this branch's snapshot still has the column", async () => {
    alter(`DROP COLUMN "name"`);
    copyFileSync(snapshot(c.root, 0), snapshot(c.root, 2));
    expect(await problems()).toContain("at this branch, the latest drizzle snapshot still has keeper.name");
  });
  it("refuses while the deployed snapshot still has the column", async () => {
    alter(`DROP COLUMN "name"`);
    expect(await problems("declared")).toContain("at declared, the latest drizzle snapshot still has keeper.name");
  });
  it.each([`export const q = "select name from keeper";`, `export const q = "SELECT NAME FROM KEEPER";`])(
    "refuses while a file of this branch names both, committed or not: %s",
    async (text) => {
      file("src/query.ts", text);
      alter(`DROP COLUMN "name"`);
      expect(await problems()).toContain("at this branch, src/query.ts names both `keeper` and `name`");
    },
  );
  it("refuses while a deployed file names both", async () => {
    alter(`DROP COLUMN "name"`);
    expect(await problems("used")).toContain("at used, src/query.ts names both `keeper` and `name`");
  });
  it.each([
    ["missing", () => rmSync(snapshot(c.root, 2))],
    ["not JSON", () => writeFileSync(snapshot(c.root, 2), "{")],
    ["without tables", () => writeFileSync(snapshot(c.root, 2), "{}")],
    ["without the table's columns", () => writeFileSync(snapshot(c.root, 2), `{"tables":{"public.keeper":{}}}`)],
  ])("refuses when this branch's snapshot is %s", async (_how, spoil) => {
    alter(`DROP COLUMN "name"`);
    spoil();
    expect(await problems()).toMatch(/`name` is still referenced .*at this branch, the latest drizzle snapshot (can't be read|doesn't list public\.keeper)/);
  });
  it.each(["no-snapshot", "broken-snapshot"])("refuses when the deployed snapshot can't be read: %s", async (ref) => {
    alter(`DROP COLUMN "name"`);
    expect(await problems(ref)).toContain(`at ${ref}, the latest drizzle snapshot can't be read`);
  });
  it.each([
    [`audit.keeper`, "audit.keeper"],
    [`"Keeper"`, "public.Keeper"],
  ])("refuses a table the snapshot doesn't list: %s", async (table, listed) => {
    alter(`DROP COLUMN "name"`, table);
    expect(await problems()).toContain(`the latest drizzle snapshot doesn't list ${listed}`);
  });
  it("refuses a name that isn't a word, which the file search can't find", async () => {
    alter(`DROP COLUMN "full name"`);
    expect(await problems()).toContain("(as a dropped column: only names of letters, digits and _ can be searched for)");
  });
  it.each([
    ["CASCADE, which drops more than the column", `DROP COLUMN "name" CASCADE`],
    ["a constraint of the same name in the statement", `DROP COLUMN "name", DROP CONSTRAINT "name"`],
    ["a constraint alone", `DROP CONSTRAINT "name"`],
  ])("answers by the name alone for %s", async (_what, cmds) => {
    alter(cmds);
    expect(await problems()).toMatch(/is still referenced under src\/ at this branch and main; contract only once no deployed or new code reads it$/m);
  });
});
