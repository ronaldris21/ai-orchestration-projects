// pnpm test:e2e — Playwright against the production build on a free 33xx port with its own throwaway database.
// Builds first if there is no build yet. Extra args go to `playwright test`.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import postgres from "postgres";
import { CREDENTIAL_ID_SUFFIX } from "../src/db/seed/ids";
import { createMigratedThrowawayDb } from "./lib/db";
import { PROJECT_ROOT } from "./lib/env";
import { STANDALONE_SERVER, startStandalone } from "./lib/server";
import { TEST_POOL_MAX } from "./lib/test-pools";

/**
 * Every password account in the throwaway database came from a sign-up in this run (fixtures may seed people; the
 * seed writer's accounts (ids ending in :credential) aren't sign-ups and aren't counted). Specs share accounts through
 * tests/e2e/fixtures/account.ts, so a full run should stay within SIGNUP_BUDGET even against the standard limit.
 */
const SIGNUP_BUDGET = 8;
async function reportSignUps(url: string) {
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const [row] = await sql<{ n: number }[]>`select count(*)::int as n from account where provider_id = 'credential' and id not like ${"%" + CREDENTIAL_ID_SUFFIX}`;
    const n = row?.n ?? 0;
    const note = n > SIGNUP_BUDGET ? ` (over the budget of ${SIGNUP_BUDGET}: use the shared account fixture)` : "";
    console.log(`e2e: ${n} sign-up${n === 1 ? "" : "s"} this run, budget ${SIGNUP_BUDGET}${note}`);
  } finally {
    await sql.end();
  }
}

if (!existsSync(STANDALONE_SERVER)) {
  const build = spawnSync("pnpm", ["build"], { cwd: PROJECT_ROOT, stdio: "inherit" });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

const db = await createMigratedThrowawayDb("ci");
let code = 1;
try {
  const server = await startStandalone({ databaseUrl: db.url, appEnv: "e2e", rateLimitProfile: "e2e", quiet: true });
  try {
    console.log(`e2e: server ${server.url}, database ${db.name}`);
    const run = spawnSync("playwright", ["test", ...process.argv.slice(2)], {
      cwd: PROJECT_ROOT,
      stdio: "inherit",
      env: { ...process.env, E2E_BASE_URL: server.url, E2E_DATABASE_URL: db.url, DB_POOL_MAX: String(TEST_POOL_MAX.server) },
    });
    code = run.status ?? 1;
    await reportSignUps(db.url);
  } finally {
    await server.stop();
  }
} finally {
  await db.drop();
}
process.exit(code);
