import postgres from "postgres";
import { afterAll, describe, expect, inject, it } from "vitest";
import { TESTING_DB_NAME, TESTING_DB_PORT } from "../../scripts/lib/db-targets";
import { envUrl } from "../../scripts/lib/deploy/database";
import { assertConnectedDb, e2eTargetProblem } from "../e2e/fixtures/e2e-target-setup";

const url = inject("databaseUrl");
const name = inject("databaseName");
const sql = postgres(url, { max: 1, onnotice: () => {} });
afterAll(async () => {
  await sql.end();
});

describe("the e2e target guard against the real testing server", () => {
  it("assertConnectedDb accepts the throwaway database this run owns, and refuses another name for the same connection", async () => {
    await expect(assertConnectedDb(sql, name)).resolves.toBeUndefined();
    await expect(assertConnectedDb(sql, "ci_1733500000000_abc123")).rejects.toThrow(/refusing/);
  });

  it("this run's throwaway URL is an allowed e2e target", () => {
    expect(e2eTargetProblem({ E2E_DATABASE_URL: url, E2E_BASE_URL: "http://127.0.0.1:3333" })).toBeNull();
  });

  it("the constants name the testing database and port that .env.testing really has, so a rename fails CI rather than a deploy", () => {
    const real = new URL(envUrl("testing"));
    expect(real.pathname.slice(1)).toBe(TESTING_DB_NAME);
    expect(Number(real.port)).toBe(TESTING_DB_PORT);
  });
});
