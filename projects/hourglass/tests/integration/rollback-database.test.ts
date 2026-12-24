// CLK-361: what a real database says to the rollback's version check. The throwaway databases are this file's or are
// only read.
import { describe, expect, inject, it } from "vitest";
import { createThrowawayDb } from "../../scripts/lib/db";
import { databaseContracts } from "../../scripts/lib/deploy/contract-floor";

const url = (change: (u: URL) => void) => {
  const u = new URL(inject("databaseUrl"));
  change(u);
  return u.toString();
};
const read = (at: string, said: string[] = []) => databaseContracts(at, "HEAD", (m) => said.push(m));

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
});
