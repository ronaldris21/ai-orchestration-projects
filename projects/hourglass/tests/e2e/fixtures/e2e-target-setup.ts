// Playwright globalSetup for every e2e run (CI's `pnpm test:e2e` and the deploy's regression): the suite may only
// write to a throwaway `ci_*` database on the testing server, behind a loopback 33xx app. It reads no env file, so it
// works from a `git archive` export, and it takes the server's own word for which database it is connected to.
import postgres from "postgres";
import { CI_DB, CI_DB_NAME } from "../../../scripts/lib/db-targets";
import { forbiddenEnvNames } from "../../../scripts/lib/release-env";
import { PORTS } from "../../../src/config/ports";
import { dbTargetProblem } from "../../../src/db/target-guard";

type Env = Readonly<Record<string, string | undefined>>;
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** Why this run's targets are not allowed, or null. Checks 1–4 of the plan; the connected database is checked by assertConnectedDb. */
export function e2eTargetProblem(env: Env): string | null {
  if (!env.E2E_DATABASE_URL) return "E2E_DATABASE_URL is not set";
  if (!env.E2E_BASE_URL) return "E2E_BASE_URL is not set";
  const db = dbTargetProblem(env.E2E_DATABASE_URL, CI_DB, env);
  if (db) return db;
  let base: URL;
  try {
    base = new URL(env.E2E_BASE_URL);
  } catch {
    return "E2E_BASE_URL is not a valid URL";
  }
  if (base.protocol !== "http:") return "E2E_BASE_URL must be http";
  if (!LOOPBACK.has(base.hostname)) return "E2E_BASE_URL must be on this machine (a loopback host)";
  const port = Number(base.port);
  const { app, previews } = PORTS;
  if (!(port >= previews.from && port <= previews.to)) return `E2E_BASE_URL must be on a ${previews.from}-${previews.to} port: app-test (${app.testing}) and app-prod (${app.production}) are never a target`;
  if (env.E2E_TARGET === "release") {
    const leaked = forbiddenEnvNames(env);
    if (leaked.length > 0) return `the release gate's environment must not carry ${leaked.join(", ")}`;
  }
  return null;
}

/** Throws unless the server says this connection is the expected throwaway database. */
export async function assertConnectedDb(sql: postgres.Sql, expectedName: string): Promise<void> {
  const [row] = await sql<{ name: string }[]>`select current_database() as name`;
  if (row?.name !== expectedName || !CI_DB_NAME.test(row.name)) throw new Error(`refusing: the connection is not the expected throwaway database (expected ${expectedName}, the server says ${row?.name ?? "nothing"})`);
}

export default async function globalSetup(): Promise<void> {
  const problem = e2eTargetProblem(process.env);
  if (problem) throw new Error(`refusing to run the e2e suite: ${problem}`);
  const url = new URL(process.env.E2E_DATABASE_URL ?? "");
  const sql = postgres(url.toString(), { max: 1, onnotice: () => {} });
  try {
    await assertConnectedDb(sql, url.pathname.slice(1));
  } finally {
    await sql.end();
  }
  console.log(`e2e target: database ${url.pathname.slice(1)}, app on port ${new URL(process.env.E2E_BASE_URL ?? "").port}`);
}
