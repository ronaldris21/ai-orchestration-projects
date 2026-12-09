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
