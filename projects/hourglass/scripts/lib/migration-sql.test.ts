import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type IndexShape, classifySql, concurrentIndex, parseHeader, probeStatement, shapeDifferences, uniqueIndexProblem } from "./migration-sql";

const one = async (sql: string) => {
  const all = await classifySql(sql);
  const worst = all.find((s) => s.verdict === "never") ?? all.find((s) => s.verdict === "contract") ?? all.find((s) => s.verdict === "backfill") ?? all.find((s) => s.verdict === "blocking") ?? all[0]!;
  return worst;
};

describe("classifySql", () => {
  it("finds nothing to refuse in any deployed Drizzle migration", async () => {
    const dir = join(import.meta.dirname, "../../drizzle");
    for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql"))) {
      const sql = readFileSync(join(dir, f), "utf8");
      const headed = parseHeader(sql).kind === "concurrently" && (await concurrentIndex(sql)) !== null;
      const hits = headed ? [] : (await classifySql(sql)).filter((s) => s.verdict !== "expand");
      expect(hits, f).toEqual([]);
    }
  });

  it.each([
    ["CREATE TABLE t (id int)"],
    ["CREATE TABLE t (a int); CREATE UNIQUE INDEX i ON t (a)"],
    ["CREATE TABLE t (a int); CREATE INDEX i ON t (a)"],
    ["CREATE TYPE e AS ENUM ('a')"],
    ["CREATE SEQUENCE s"],
    ["COMMENT ON TABLE t IS 'x'"],
    ["ALTER TYPE e ADD VALUE 'b'"],
    ["ALTER TABLE t ADD COLUMN c int"],
    ["ALTER TABLE t ADD c int NOT NULL DEFAULT 0"],
    ["ALTER TABLE t ALTER COLUMN c SET DEFAULT 1"],
    ["ALTER TABLE t ALTER COLUMN c DROP NOT NULL"],
    ["ALTER TABLE t ADD CONSTRAINT k CHECK (a > 0) NOT VALID"],
    ["ALTER TABLE t ADD COLUMN p uuid; ALTER TABLE t ADD CONSTRAINT f FOREIGN KEY (p) REFERENCES u(id) ON DELETE cascade ON UPDATE no action"],
    ["CREATE TABLE n (a int); ALTER TABLE n ADD CONSTRAINT k CHECK (a is not null)"],
    ["INSERT INTO t (a) VALUES (1) ON CONFLICT DO NOTHING"],
  ])("expand: %s", async (sql) => {
    expect((await one(sql)).verdict).toBe("expand");
  });

  it.each([
    ["CREATE INDEX x ON time_entries (workspace_id)"],
    ["CREATE UNIQUE INDEX x ON time_entries (workspace_id)"],
    ["CREATE TABLE IF NOT EXISTS time_entries (id uuid); CREATE INDEX x ON time_entries (id)"],
    ["CREATE TABLE other.time_entries (id uuid); CREATE INDEX x ON time_entries (id)"],
  ])("blocking: %s", async (sql) => {
    expect((await one(sql)).verdict).toBe("blocking");
  });

  it("sorts CREATE INDEX CONCURRENTLY as concurrently and reports the index", async () => {
    const [s] = await classifySql('CREATE INDEX CONCURRENTLY IF NOT EXISTS "t_ws_idx" ON "time_entries" ("workspace_id")');
    expect(s).toMatchObject({ verdict: "concurrently", index: { name: "t_ws_idx", table: "time_entries", unique: false, ifNotExists: true } });
    const [u] = await classifySql("CREATE UNIQUE INDEX CONCURRENTLY u ON t (a)");
    expect(u).toMatchObject({ verdict: "concurrently", index: { unique: true, ifNotExists: false } });
  });

  it.each([
    ["CREATE UNIQUE INDEX CONCURRENTLY u ON t (workspace_id, id)", { schema: "public", plainKeys: ["workspace_id", "id"], partial: false }],
    ['CREATE UNIQUE INDEX CONCURRENTLY u ON "t" ("a", "b")', { plainKeys: ["a", "b"] }],
    ["CREATE UNIQUE INDEX CONCURRENTLY u ON t (lower(id))", { plainKeys: [] }],
    ['CREATE UNIQUE INDEX CONCURRENTLY u ON t (ws, id COLLATE "C")', { plainKeys: ["ws"] }],
    ["CREATE UNIQUE INDEX CONCURRENTLY u ON t (ws, id text_pattern_ops)", { plainKeys: ["ws"] }],
    ["CREATE UNIQUE INDEX CONCURRENTLY u ON t (ws) INCLUDE (id)", { plainKeys: ["ws"] }],
    ["CREATE UNIQUE INDEX CONCURRENTLY u ON t (ws, id DESC)", { plainKeys: ["ws", "id"] }],
    ["CREATE UNIQUE INDEX CONCURRENTLY u ON t (id) WHERE ws > 0", { plainKeys: ["id"], partial: true }],
    ["CREATE UNIQUE INDEX CONCURRENTLY u ON other.t (id)", { schema: "other" }],
  ])("reports the key facts of %s", async (sql, facts) => {
    const [s] = await classifySql(sql);
    expect(s?.index).toMatchObject(facts);
  });

  it.each([
    ["DROP TABLE t", ["t"]],
    ["DROP SCHEMA public CASCADE", ["public"]],
    ["DROP VIEW v", ["v"]],
    ["DROP SEQUENCE s", ["s"]],
    ["DROP FUNCTION f()", ["f"]],
    ["DROP EXTENSION pgcrypto", ["pgcrypto"]],
    ["DROP TRIGGER tr ON t", ["tr"]],
    ["DROP INDEX i", ["i"]],
    ["DROP TYPE e", ["e"]],
    ["ALTER TABLE t DROP COLUMN c", ["c"]],
    ["ALTER TABLE t DROP c", ["c"]],
    ["ALTER TABLE t DROP CONSTRAINT k", ["k"]],
    ["ALTER TABLE t RENAME COLUMN c TO d", ["c"]],
    ["ALTER TABLE t RENAME c TO d", ["c"]],
    ["ALTER TABLE t RENAME TO u", ["t"]],
    ["ALTER TABLE t RENAME CONSTRAINT a TO b", ["a"]],
    ["ALTER TYPE e RENAME VALUE 'a' TO 'b'", ["a"]],
    ["ALTER TABLE t SET SCHEMA s", ["t"]],
    ["ALTER TABLE t ALTER COLUMN c TYPE bigint", []],
    ["ALTER TABLE t ALTER c TYPE bigint", []],
    ["ALTER TABLE t ALTER COLUMN c SET NOT NULL", []],
    ["ALTER TABLE t ALTER c SET NOT NULL", []],
    ["ALTER TABLE t ADD COLUMN c int NOT NULL", []],
    ["ALTER TABLE t ADD c int NOT NULL", []],
    ["ALTER TABLE t ADD COLUMN c int CHECK (c IS NOT NULL)", []],
    ["ALTER TABLE t ADD CONSTRAINT k CHECK (a > 0)", []],
    ["ALTER TABLE t ALTER COLUMN c DROP DEFAULT", []],
    ["CREATE TABLE IF NOT EXISTS time_entries (id uuid); ALTER TABLE time_entries DROP COLUMN description", ["description"]],
    ["CREATE TEMP TABLE time_entries (id uuid); ALTER TABLE time_entries DROP COLUMN description", ["description"]],
    ["CREATE TABLE other.time_entries (id uuid); ALTER TABLE time_entries DROP COLUMN description", ["description"]],
    ["ALTER TYPE workspace_role RENAME TO role", ["workspace_role"]],
    ["ALTER TABLE t ADD CONSTRAINT f FOREIGN KEY (a) REFERENCES u(id)", []],
    ["CREATE VIEW v AS SELECT 1", []],
  ])("contract: %s", async (sql, names) => {
    const s = await one(sql);
    expect(s.verdict).toBe("contract");
    expect(s.names).toEqual(names);
  });

  it.each([
    ["UPDATE t SET a = 1 WHERE a IS NULL"],
    ["INSERT INTO t (a) VALUES (1) ON CONFLICT (a) DO UPDATE SET b = 2"],
  ])("backfill: %s", async (sql) => {
    expect((await one(sql)).verdict).toBe("backfill");
  });

  it.each([
    ["TRUNCATE t"],
    ["DELETE FROM t WHERE a = 1"],
    ["UPDATE t SET a = 1"],
    ["MERGE INTO t USING u ON t.id = u.id WHEN MATCHED THEN DELETE"],
    ["DO $$ BEGIN DROP TABLE t; END $$"],
    ["CREATE FUNCTION f() RETURNS void LANGUAGE sql AS $$ DELETE FROM t $$"],
    ["CALL p()"],
    ["PREPARE q AS DELETE FROM t; EXECUTE q"],
    ["SELECT f()"],
    ["WITH x AS (DELETE FROM t RETURNING *) SELECT 1"],
    ["WITH x AS (DELETE FROM t RETURNING *) INSERT INTO u SELECT * FROM x"],
  ])("never: %s", async (sql) => {
    expect((await one(sql)).verdict).toBe("never");
  });

  it("rejects SQL Postgres can't parse", async () => {
    await expect(classifySql("ALTER TABLE t DROPP COLUMN c")).rejects.toThrow();
  });
});

describe("concurrentIndex", () => {
  it("names the index of a lone CREATE INDEX CONCURRENTLY, and nothing else", async () => {
    expect(await concurrentIndex("-- concurrently: CLK-70\nCREATE INDEX CONCURRENTLY IF NOT EXISTS i ON t (a);")).toEqual({ name: "i", schema: "public", table: "t", unique: false, ifNotExists: true, plainKeys: ["a"], partial: false });
    expect(await concurrentIndex("CREATE INDEX i ON t (a)")).toBeNull();
    expect(await concurrentIndex("CREATE INDEX CONCURRENTLY a ON t (a); CREATE INDEX CONCURRENTLY b ON t (b)")).toBeNull();
    expect(await concurrentIndex("ALTER TABLE t ADD COLUMN c int")).toBeNull();
  });
});

describe("parseHeader", () => {
  it("reads a concurrently line, and flags a malformed one", () => {
    expect(parseHeader("-- concurrently: CLK-70\nCREATE INDEX CONCURRENTLY IF NOT EXISTS i ON t (a)")).toEqual({ kind: "concurrently", ticket: "CLK-70" });
    expect(parseHeader("-- concurrently CLK-1\nCREATE INDEX CONCURRENTLY i ON t (a)")).toMatchObject({ kind: "malformed" });
  });
  it("reads a contract or backfill line among the leading comments", () => {
    expect(parseHeader("-- why\n-- contract: CLK-9 expands-in: 0004_tags\nDROP TABLE t")).toEqual({ kind: "contract", ticket: "CLK-9", expandsIn: "0004_tags" });
    expect(parseHeader("\n-- backfill: CLK-9\nUPDATE t SET a=1 WHERE a IS NULL")).toEqual({ kind: "backfill", ticket: "CLK-9" });
  });
  it("ignores a header after the first statement, and flags a malformed one", () => {
    expect(parseHeader("DROP TABLE t;\n-- contract: CLK-9 expands-in: 0004_tags")).toEqual({ kind: "none" });
    expect(parseHeader("-- contract: CLK-9")).toMatchObject({ kind: "malformed" });
  });
});

describe("uniqueIndexProblem", () => {
  const problem = async (sql: string, primaryKey: string[] | null) => {
    const index = await concurrentIndex(`CREATE ${sql}`);
    if (!index) throw new Error(`not a concurrent index: ${sql}`);
    return uniqueIndexProblem(index, primaryKey);
  };
  const U = "UNIQUE INDEX CONCURRENTLY IF NOT EXISTS u ON";

  it.each([
    [`${U} t (workspace_id, id)`, ["id"]],
    [`${U} t (id)`, ["id"]],
    [`${U} t ("id", "workspace_id")`, ["id"]],
    [`${U} t (workspace_id, id DESC)`, ["id"]],
    [`${U} t (workspace_id, time_entry_id, tag_id)`, ["time_entry_id", "tag_id"]],
    [`${U} public.t (workspace_id, id)`, ["id"]],
    ["INDEX CONCURRENTLY IF NOT EXISTS i ON t (ws)", null],
    ["INDEX CONCURRENTLY IF NOT EXISTS i ON t (lower(ws))", []],
  ])("allows %s with primary key %j", async (sql, pk) => {
    expect(await problem(sql, pk)).toBeNull();
  });

  it.each([
    [`${U} t (workspace_id)`, ["id"], /primary key column\(s\) id /],
    [`${U} t (workspace_id, time_entry_id)`, ["time_entry_id", "tag_id"], /primary key column\(s\) tag_id /],
    [`${U} t (lower(id))`, ["id"], /primary key column\(s\) id as bare columns/],
    [`${U} t (id COLLATE "C")`, ["id"], /bare columns \(no expression, COLLATE or opclass\)/],
    [`${U} t (id text_pattern_ops)`, ["id"], /bare columns/],
    [`${U} t (ws) INCLUDE (id)`, ["id"], /bare columns/],
    [`${U} t (workspace_id, id) WHERE ws > 0`, ["id"], /partial \(WHERE\) unique index is not supported/],
    [`${U} other.t (workspace_id, id)`, ["id"], /public schema/],
    [`${U} t (id)`, null, /has no primary key/],
    [`${U} t (id)`, [], /has no primary key/],
  ])("refuses %s with primary key %j", async (sql, pk, message) => {
    expect(await problem(sql, pk)).toMatch(message);
  });

  it("mutation row: a unique index without the primary key is refused (red if the PK condition is removed)", async () => {
    expect(await problem("UNIQUE INDEX CONCURRENTLY IF NOT EXISTS u ON projects (workspace_id)", ["id"])).toMatch(/primary key/);
  });
});

describe("probeStatement", () => {
  it.each([
    ["CREATE INDEX CONCURRENTLY IF NOT EXISTS i ON \"time_entries\" (a, b);", 'CREATE INDEX IF NOT EXISTS i ON pg_temp."time_entries" (a, b);'],
    ["-- concurrently: CLK-1\nCREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS k ON public.t (a, id)", '-- concurrently: CLK-1\nCREATE UNIQUE INDEX IF NOT EXISTS k ON pg_temp."t" (a, id)'],
    ['CREATE INDEX CONCURRENTLY k ON "Tëst" (ws)', 'CREATE INDEX k ON pg_temp."Tëst" (ws)'],
    ['create /* c */ unique index /* d */ concurrently k on public . "x" (a)', 'create /* c */ unique index /* d */ k on pg_temp."x" (a)'],
    ["CREATE INDEX CONCURRENTLY IF NOT EXISTS i ON session (user_id)", 'CREATE INDEX IF NOT EXISTS i ON pg_temp."session" (user_id)'],
    ["CREATE INDEX CONCURRENTLY IF NOT EXISTS i ON public.session (user_id)", 'CREATE INDEX IF NOT EXISTS i ON pg_temp."session" (user_id)'],
    ["CREATE INDEX CONCURRENTLY i ON ONLY ( public . \"Tëst\" ) (a)", 'CREATE INDEX i ON ONLY ( pg_temp."Tëst" ) (a)'],
    ["CREATE INDEX CONCURRENTLY i ON t (a) WHERE b = 'concurrently on x'", "CREATE INDEX i ON pg_temp.\"t\" (a) WHERE b = 'concurrently on x'"],
  ])("rewrites %s", async (sql, expected) => {
    expect(await probeStatement(sql)).toBe(expected);
  });

  it("keeps the INCLUDE of the deployed 0008 migration and builds on pg_temp without CONCURRENTLY", async () => {
    const out = await probeStatement(readFileSync(join(import.meta.dirname, "../../drizzle/0008_entries_project_index.sql"), "utf8"));
    expect(out).toContain('ON pg_temp."time_entries" USING btree');
    expect(out).toContain('INCLUDE ("user_id","duration_seconds","billable")');
    expect(out.replace(/--[^\n]*\n/, "")).not.toMatch(/concurrently/i);
  });

  it.each([
    ["CREATE INDEX i ON t (a)"],
    ["ALTER TABLE t ADD COLUMN c int"],
    ["CREATE INDEX CONCURRENTLY a ON t (a); CREATE INDEX CONCURRENTLY b ON t (b)"],
    ["CREATE INDEX CONCURRENTLY a ON t (a); DROP TABLE t"],
  ])("throws on %s: it is not exactly one concurrent index statement", async (sql) => {
    await expect(probeStatement(sql)).rejects.toThrow();
  });
});

describe("shapeDifferences", () => {
  const base: IndexShape = {
    method: "btree", unique: true, nullsNotDistinct: false, constraint: [false, false, true], keys: ["ws", "id"], include: [], collations: ["0", "0"],
    opclasses: ["1978", "1978"], options: [0, 0], expressions: null, predicate: null,
  };
  it("is empty for equal shapes", () => {
    expect(shapeDifferences(base, structuredClone(base))).toEqual([]);
  });
  it.each<[string, Partial<IndexShape>]>([
    ["access method", { method: "hash" }],
    ["uniqueness", { unique: false }],
    ["NULLS NOT DISTINCT", { nullsNotDistinct: true }],
    ["constraint (primary key, exclusion or deferrable)", { constraint: [true, false, true] }],
    ["key columns", { keys: ["id", "ws"] }],
    ["INCLUDE columns", { include: ["v"] }],
    ["collations", { collations: ["0", "12"] }],
    ["operator classes", { opclasses: ["1978", "3126"] }],
    ["sort order (DESC/NULLS FIRST)", { options: [3, 0] }],
    ["expressions", { expressions: "(v + 1)" }],
    ["WHERE predicate", { predicate: "(v > 0)" }],
  ])("names %s alone", (label, change) => {
    expect(shapeDifferences({ ...base, ...change }, base)).toEqual([label]);
  });
  it("lists several in field order", () => {
    expect(shapeDifferences({ ...base, predicate: "(v > 0)", keys: ["ws"] }, base)).toEqual(["key columns", "WHERE predicate"]);
  });
});
