// pnpm test:e2e — Playwright against the production build on a free 33xx port with its own throwaway database.
// Builds first if there is no build yet. Extra args go to `playwright test`.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createMigratedThrowawayDb } from "./lib/db";
import { PROJECT_ROOT } from "./lib/env";
import { STANDALONE_SERVER, startStandalone } from "./lib/server";

if (!existsSync(STANDALONE_SERVER)) {
  const build = spawnSync("pnpm", ["build"], { cwd: PROJECT_ROOT, stdio: "inherit" });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

const db = await createMigratedThrowawayDb("ci");
let code = 1;
try {
  const server = await startStandalone({ databaseUrl: db.url, appEnv: "e2e", quiet: true });
  try {
    console.log(`e2e: server ${server.url}, database ${db.name}`);
    const run = spawnSync("playwright", ["test", ...process.argv.slice(2)], {
      cwd: PROJECT_ROOT,
      stdio: "inherit",
      env: { ...process.env, E2E_BASE_URL: server.url, E2E_DATABASE_URL: db.url },
    });
    code = run.status ?? 1;
  } finally {
    await server.stop();
  }
} finally {
  await db.drop();
}
process.exit(code);
