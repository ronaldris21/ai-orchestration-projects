// pnpm test:e2e — Playwright against the production build on a free 33xx port with its own throwaway database.
// Builds first unless the build there is of what is checked out (lib/build-stamp.ts). Extra args go to `playwright test`.
// `--last-failed` is refused unless the list is of this commit and these arguments, on a clean tree (lib/last-failed.ts).
import { spawnSync } from "node:child_process";
import postgres from "postgres";
import { CREDENTIAL_ID_SUFFIX } from "../src/db/seed/ids";
import { needsBuild } from "./lib/build-stamp";
import { serverRoleProblem } from "./lib/app-role";
import { createMigratedThrowawayDb } from "./lib/db";
import { PROJECT_ROOT } from "./lib/env";
import { lastFailedRefusal, runKeepingList } from "./lib/last-failed";
import { startStandalone } from "./lib/server";
import { CI_E2E_SERVER } from "./lib/e2e-server";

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

const args = process.argv.slice(2);
const refused = lastFailedRefusal(PROJECT_ROOT, args);
if (refused) {
  console.error(refused);
  process.exit(2);
}

if (needsBuild(PROJECT_ROOT)) {
  const build = spawnSync("pnpm", ["build"], { cwd: PROJECT_ROOT, stdio: "inherit" });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

const db = await createMigratedThrowawayDb("ci");
let code = 1;
try {
  const server = await startStandalone({ databaseUrl: db.appUrl, ...CI_E2E_SERVER, quiet: true });
  try {
    console.log(`e2e: server ${server.url}, database ${db.name}`);
    code = runKeepingList(PROJECT_ROOT, args, (env) => {
      const run = spawnSync("playwright", ["test", ...args], {
        cwd: PROJECT_ROOT,
        stdio: "inherit",
        env: { ...process.env, ...env, E2E_BASE_URL: server.url, E2E_DATABASE_URL: db.url, E2E_APP_DATABASE_URL: db.appUrl },
      });
      return run.status ?? 1;
    });
    await reportSignUps(db.url);
    const wrongRole = await serverRoleProblem(db.url, server.url, db.appRole);
    if (wrongRole) {
      console.error(`e2e: ${wrongRole}`);
      code ||= 1;
    }
  } finally {
    await server.stop();
  }
} finally {
  await db.drop();
}
process.exit(code);
