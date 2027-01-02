import { is } from "drizzle-orm";
import { PgTable, getTableConfig } from "drizzle-orm/pg-core";
import postgres from "postgres";
import { afterAll, describe, expect, inject, it } from "vitest";
import * as schema from "@/db/schema";

/** Tables that hold no per-workspace customer rows. Every other table must have a non-null workspace_id. */
const EXEMPT: Record<string, string> = {
  user: "better-auth: a person can belong to several workspaces",
  session: "better-auth: a login, keyed by user; active_workspace_id is null until a workspace is picked",
  account: "better-auth: credentials belong to the user, not a workspace",
  verification: "better-auth: email and reset tokens exist before any workspace",
  app_meta: "deploy facts, not customer data",
  workspaces: "the tenant itself: its id is the workspace_id",
  login_attempts: "platform login counter keyed by an email digest; exists before any workspace, holds no customer data",
  billing_subscriptions: "outlives its workspace until the provider has stopped charging: workspace_id becomes null",
  billing_events: "arrives before we know whose it is; holds ids and times only",
  billing_fake_records: "the test provider's own records; always empty in production",
  email_outbox: "messages waiting to be sent, encrypted and keyed by an HMAC of the address; one can exist before any workspace",
};

type Table = { name: string; workspaceIdNotNull: boolean };

function violations(tables: Table[]): string[] {
  return tables
    .filter((t) => !(t.name in EXEMPT) && !t.workspaceIdNotNull)
    .map(
      (t) =>
        `${t.name}: no non-null workspace_id. Add workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id), ` +
        `or, if it holds no customer data, add it to EXEMPT in this file with the reason.`,
    );
}

const sql = postgres(inject("databaseUrl"), { max: 1, onnotice: () => {} });
afterAll(async () => {
  await sql.end();
});

describe("every customer table has a non-null workspace_id", () => {
  it("in the migrated database", async () => {
    const rows = await sql<{ name: string; is_nullable: string | null }[]>`
      select t.table_name as name, c.is_nullable
      from information_schema.tables t
      left join information_schema.columns c
        on c.table_schema = t.table_schema and c.table_name = t.table_name and c.column_name = 'workspace_id'
      where t.table_schema = 'public' and t.table_type = 'BASE TABLE'`;
    expect(rows.map((r) => r.name)).toContain("app_meta");
    expect(violations(rows.map((r) => ({ name: r.name, workspaceIdNotNull: r.is_nullable === "NO" })))).toEqual([]);
  });

  it("in the Drizzle schema exports", () => {
    const tables = Object.values(schema)
      .filter((v) => is(v, PgTable))
      .map((t) => {
        const { name, columns } = getTableConfig(t);
        return { name, workspaceIdNotNull: columns.some((c) => c.name === "workspace_id" && c.notNull) };
      });
    expect(tables.map((t) => t.name)).toContain("app_meta");
    expect(violations(tables)).toEqual([]);
  });
});

// CLK-76: an instant is a timestamptz (a `timestamp` column drops the offset, so each reader guesses the zone), and a
// duration named *_seconds is a whole number of seconds in an integer column.

/** "table.column" that may break the rule, with the reason. An entry that no longer breaks it fails. */
const TIME_EXEMPT: Record<string, string> = {};

/** `type` is Postgres's (information_schema `udt_name`) or Drizzle's `getSQLType()`; arrays are judged by their element. */
type Column = { table: string; column: string; type: string };

function badTimeColumns(columns: Column[]): string[] {
  return columns.flatMap(({ table, column, type }) => {
    const base = type.replace(/^_/, "").replace(/(\[\d*\])+$/, "").replace(/\s*\(\d+\)/, "");
    if (base === "timestamp" || base === "timestamp without time zone") return [`${table}.${column}`];
    return column.endsWith("_seconds") && base !== "integer" && base !== "int4" ? [`${table}.${column}`] : [];
  });
}

const HOW = "use timestamp(name, { withTimezone: true }) or integer(name), or list the column in TIME_EXEMPT with the reason";

const publicColumns = (query: postgres.Sql | postgres.TransactionSql) =>
  query<Column[]>`
    select table_name as "table", column_name as "column", udt_name as type
    from information_schema.columns where table_schema = 'public'`;

describe("time columns are timestamptz, and *_seconds columns are integer", () => {
  it("in the migrated database", async () => {
    const columns = await publicColumns(sql);
    expect(columns.map((c) => `${c.table}.${c.column}`)).toContain("time_entries.duration_seconds");
    const bad = badTimeColumns(columns);
    expect(bad.filter((key) => !(key in TIME_EXEMPT)), HOW).toEqual([]);
    expect(Object.keys(TIME_EXEMPT).filter((key) => !bad.includes(key)), "delete these from TIME_EXEMPT").toEqual([]);
  });

  it("in the Drizzle schema exports", () => {
    const columns = Object.values(schema)
      .filter((v) => is(v, PgTable))
      .flatMap((t) => {
        const { name, columns } = getTableConfig(t);
        return columns.map((c) => ({ table: name, column: c.name, type: c.getSQLType() }));
      });
    expect(columns.map((c) => `${c.table}.${c.column}`)).toContain("time_entries.duration_seconds");
    expect(badTimeColumns(columns).filter((key) => !(key in TIME_EXEMPT)), HOW).toEqual([]);
  });

  it("catches planted columns", async () => {
    // Created and read inside one transaction that rolls back, so the test files sharing this database never see it.
    const rollback = new Error("rollback");
    let columns: Column[] = [];
    await sql
      .begin(async (tx) => {
        await tx`create table plant_time (at timestamp, later timestamp(3)[], zoned timestamptz, rest_seconds bigint, gap_seconds numeric, ok_seconds integer)`;
        columns = [...(await publicColumns(tx))].filter((c) => c.table === "plant_time");
        throw rollback;
      })
      .catch((error: unknown) => {
        if (error !== rollback) throw error;
      });
    expect(badTimeColumns(columns).sort()).toEqual(["plant_time.at", "plant_time.gap_seconds", "plant_time.later", "plant_time.rest_seconds"]);
    const drizzle = ["timestamp", "timestamp (3)", "timestamp[]", "timestamp with time zone", "timestamp (3) with time zone"];
    expect(badTimeColumns(drizzle.map((type, i) => ({ table: "t", column: `c${i}`, type })))).toEqual(["t.c0", "t.c1", "t.c2"]);
  });
});
