// pnpm build — `next build` (standalone output), then make .next/standalone self-contained and secret-free.
//
// Next loads .env.production into the build process and copies it into .next/standalone. Neither is acceptable:
// the build must never be able to reach production, and a standalone server started for previews/e2e must get its
// configuration only from the environment it is launched with. So we override the DB/auth variables with inert
// placeholders for the build (shell env beats .env files) and delete any .env file from the output.
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { stampedBuild } from "./lib/build-stamp";
import { PROJECT_ROOT } from "./lib/env";

function build(): number {
  const result = spawnSync("next", ["build"], {
    cwd: PROJECT_ROOT,
    stdio: "inherit",
    env: {
      ...process.env,
      APP_ENV: "build",
      DATABASE_URL: "postgres://build:build@127.0.0.1:1/no_database_at_build_time",
      BETTER_AUTH_SECRET: "build-time-placeholder-not-a-secret",
      POSTGRES_PASSWORD: "build-time-placeholder",
    },
  });
  if (result.status !== 0) return result.status ?? 1;

  const standalone = join(PROJECT_ROOT, ".next", "standalone");
  for (const f of readdirSync(standalone)) if (f.startsWith(".env")) rmSync(join(standalone, f));
  cpSync(join(PROJECT_ROOT, ".next", "static"), join(standalone, ".next", "static"), { recursive: true });
  if (existsSync(join(PROJECT_ROOT, "public"))) cpSync(join(PROJECT_ROOT, "public"), join(standalone, "public"), { recursive: true });
  console.log("standalone output ready: .next/standalone/server.js (no .env files inside)");
  return 0;
}

// CLK-106: a build is stamped only when every step of it succeeded.
process.exit(stampedBuild(PROJECT_ROOT, build));
