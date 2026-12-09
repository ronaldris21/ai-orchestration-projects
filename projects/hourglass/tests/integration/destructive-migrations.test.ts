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

/** Adds 0001_plant with this SQL to the working tree's journal, as drizzle would. */
function plant(sql: string) {
  const journal = readJournal(r.root);
  journal.entries.push({ idx: 1, version: "7", when: Date.now(), tag: "0001_plant", breakpoints: true });
  writeFileSync(join(r.root, JOURNAL_PATH), JSON.stringify(journal, null, 2));
  writeFileSync(join(r.root, "drizzle", "0001_plant.sql"), sql);
  copyFileSync(join(r.root, "drizzle/meta/0000_snapshot.json"), join(r.root, "drizzle/meta/0001_snapshot.json"));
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
