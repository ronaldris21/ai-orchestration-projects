// CLK-52 AC3: a backfill must be idempotent. The deploy rehearsal re-runs every pending backfill on the copy of
// production inside a rolled-back transaction; any changed row fails the rehearsal.
import postgres from "postgres";
import { afterAll, beforeAll, expect, it } from "vitest";
import { type ThrowawayDb, createMigratedThrowawayDb } from "../../scripts/lib/db";
import { backfillRerunProblems } from "../../scripts/lib/deploy/database";

let db: ThrowawayDb;
let sql: postgres.Sql;
beforeAll(async () => {
  db = await createMigratedThrowawayDb("ci");
  sql = postgres(db.url, { max: 1, onnotice: () => {} });
  await sql`create table clk52_backfill (id int primary key, n int)`;
  await sql`insert into clk52_backfill values (1, null), (2, 5)`;
}, 60_000);
afterAll(async () => {
  await sql?.end();
  await db?.drop();
});

const rows = () => sql`select id, n from clk52_backfill order by id`;

it("an increment is not idempotent: the re-run changes rows, and is rolled back", async () => {
  const m = { tag: "0009_bump", sql: `-- backfill: CLK-52\nUPDATE clk52_backfill SET n = n + 1 WHERE n IS NOT NULL;` };
  const before = await rows();
  expect(await backfillRerunProblems(db.url, [m])).toEqual(["backfill 0009_bump is not idempotent: running it again changed clk52_backfill"]);
  expect(await rows()).toEqual(before);
});

it("filling only what is still empty is idempotent", async () => {
  const m = { tag: "0009_fill", sql: `-- backfill: CLK-52\nUPDATE clk52_backfill SET n = 0 WHERE n IS NULL;` };
  await sql.unsafe(m.sql);
  expect(await backfillRerunProblems(db.url, [m])).toEqual([]);
});

it("only files marked as backfills are re-run", async () => {
  expect(await backfillRerunProblems(db.url, [{ tag: "0009_plain", sql: "UPDATE clk52_backfill SET n = n + 1 WHERE true" }])).toEqual([]);
});
