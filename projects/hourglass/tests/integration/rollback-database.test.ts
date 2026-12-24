// CLK-361: what a real database says to the rollback's version check. The throwaway databases are this file's or are
// only read.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import postgres from "postgres";
import { describe, expect, inject, it } from "vitest";
import { createThrowawayDb } from "../../scripts/lib/db";
import { databaseContracts } from "../../scripts/lib/deploy/contract-floor";
import { PROJECT_ROOT } from "../../scripts/lib/env";

const url = (change: (u: URL) => void) => {
  const u = new URL(inject("databaseUrl"));
  change(u);
  return u.toString();
};
const read = (at: string, said: string[] = []) => databaseContracts(at, "HEAD", [], (m) => said.push(m));

describe("databaseContracts against a real server", () => {
  it("reads the count of a migrated database, without calling it unanswered", async () => {
    const said: string[] = [];
    await expect(read(inject("databaseUrl"), said)).resolves.toBeInstanceOf(Array);
    expect(said).toEqual([]);
  });

  it("refuses a database with no migrations table", async () => {
    const empty = await createThrowawayDb("ci");
    try {
      await expect(read(empty.url)).rejects.toThrow(/answers and records no migrations/);
    } finally {
      await empty.drop();
    }
  });

  it("refuses when the server answers with an error", async () => {
    const missing = url((u) => (u.pathname = "/ci_0000000000000_absent"));
    await expect(read(missing)).rejects.toThrow(/answers and its migrations can't be read: database .* does not exist/);
  });

  it("counts main when no server answers", async () => {
    const said: string[] = [];
    await expect(read(url((u) => (u.port = "1")), said)).resolves.toBeInstanceOf(Array);
    expect(said).toEqual(["the database does not answer, so every migration on HEAD is counted"]);
  });

  // The read runs in its own process, as a rollback's does: an open connection must not keep it alive.
  it("counts main when the migrations table stays locked, and lets the process end", async () => {
    const db = await createThrowawayDb("ci");
    const holder = postgres(db.url, { max: 1, onnotice: () => {} });
    const script = `import("./scripts/lib/deploy/contract-floor.ts").then((m) => m.databaseContracts(process.env.LOCKED_URL, "HEAD", [], console.log))`;
    try {
      await holder`create schema drizzle`;
      await holder`create table drizzle.__drizzle_migrations (id int)`;
      await holder.begin(async (sql) => {
        await sql`lock table drizzle.__drizzle_migrations in access exclusive mode`;
        const child = await promisify(execFile)(process.execPath, ["--import", "tsx", "-e", script], { cwd: PROJECT_ROOT, env: { ...process.env, LOCKED_URL: db.url }, timeout: 15_000 });
        expect(child.stdout).toContain("the database does not answer");
      });
    } finally {
      await holder.end({ timeout: 1 });
      await db.drop();
    }
  });
});
