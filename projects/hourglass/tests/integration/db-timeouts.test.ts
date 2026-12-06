// CLK-70: app connections cut slow statements and hung transactions.
import postgres from "postgres";
import { afterEach, describe, expect, inject, it } from "vitest";
import { clientOptions, getDb } from "@/db/client";
import { sql } from "drizzle-orm";

const url = inject("databaseUrl");
const open: postgres.Sql[] = [];
const connect = (opts: Parameters<typeof clientOptions>[0]) => {
  const c = postgres(url, { ...clientOptions(opts), max: 1, onnotice: () => {} });
  open.push(c);
  return c;
};
afterEach(async () => {
  await Promise.all(open.splice(0).map((c) => c.end()));
});

describe("app connection timeouts", () => {
  it("getDb() connections carry statement_timeout 15 s, idle-in-transaction 30 s and a named application", async () => {
    process.env.DATABASE_URL = url;
    const db = getDb();
    const [stmt] = await db.execute<{ statement_timeout: string }>(sql`show statement_timeout`);
    const [idle] = await db.execute<{ idle_in_transaction_session_timeout: string }>(sql`show idle_in_transaction_session_timeout`);
    const [app] = await db.execute<{ application_name: string }>(sql`show application_name`);
    expect([stmt?.statement_timeout, idle?.idle_in_transaction_session_timeout, app?.application_name]).toEqual(["15s", "30s", "hourglass-app"]);
  });

  it("cuts a transaction that sits idle past the limit", async () => {
    const c = connect({ statementTimeoutMs: 15_000, idleInTransactionMs: 1_000 });
    const err = await c
      .begin(async (tx) => {
        await tx`select 1`;
        await new Promise((r) => setTimeout(r, 1_500));
        await tx`select 1`;
      })
      .then(
        () => null,
        (e: unknown) => e as { code?: string; message: string },
      );
    console.log(`idle in transaction for 1.5 s with a 1 s limit: ${err?.code ?? "not cut"} ${err?.message ?? ""}`);
    expect(err).not.toBeNull();
    expect(err?.code === "25P03" || /terminat|ended|closed/i.test(err?.message ?? "")).toBe(true);
  });

  it("cuts a statement that runs past the limit", async () => {
    const c = connect({ statementTimeoutMs: 300, idleInTransactionMs: 30_000 });
    await expect(c`select pg_sleep(2)`).rejects.toMatchObject({ code: "57014" });
  });
});
