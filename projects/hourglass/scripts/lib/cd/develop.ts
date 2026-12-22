// The development deploy (CLK-45): `dev` → app-dev on :3000 against db-dev. Build the commit's image, migrate db-dev,
// swap app-dev to the new tag, wait until :3000 reports the commit. Development only: every step is pinned to
// APP_ENV=development, the db-dev database and the app-dev service, and none of them can be pointed elsewhere.
import { join } from "node:path";
import { applyLiveMemory } from "../deploy/db-container";
import { PROJECT_ROOT } from "../env";
import { LockLostError } from "../lock";
import { childEnv, lastLines, runLogged } from "./exec";
import type { DeployOutcome } from "./plan";
import { short } from "./plan";

const DEV = { service: "app-dev", tagVar: "HOURGLASS_DEV_TAG", port: 3000, appEnv: "development" } as const;

/** The compose files that define app-dev: the shared one (databases) plus infra/docker-compose.app-dev.yml. */
export const devComposeArgs = (root = PROJECT_ROOT) => [
  "compose",
  "-f",
  join(root, "infra", "docker-compose.yml"),
  "-f",
  join(root, "infra", "docker-compose.app-dev.yml"),
];

class StepError extends Error {
  constructor(
    readonly step: string,
    message: string,
  ) {
    super(message);
  }
}

class LostError extends Error {
  constructor(
    readonly step: string,
    message: string,
  ) {
    super(message);
  }
}

async function waitServes(port: number, sha: string, timeoutMs = 120_000): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  let last = "no answer";
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(3000) });
      const body = (await res.json()) as { version?: string; db?: string; env?: string };
      if (res.status === 200 && body.version === short(sha) && body.db === "ok") return `env=${body.env} db=ok version=${body.version}`;
      last = `${res.status} ${JSON.stringify(body)}`;
    } catch (err) {
      last = err instanceof Error ? err.message : String(err);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new StepError("health", `:${port} did not report ${short(sha)} within ${timeoutMs / 1000}s (last: ${last})`);
}

/**
 * Deploys `sha` to development. `source` is a clean checkout of exactly that commit (CD's worktree): the image is
 * built from it and its migrations are applied to db-dev. app-dev itself is defined by this checkout's compose files.
 * `assertHeld` (the cd lock's strict check) runs before each step that changes something shared; a lost lock returns
 * `lost`, which is not an attempt.
 */
export async function deployDevelopment(sha: string, source: string, logFile: string, log: (m: string) => void, assertHeld: () => Promise<void>): Promise<DeployOutcome> {
  const tag = short(sha);
  const image = `hourglass:${tag}`;
  const step = async (name: string, cmd: string, args: string[], opts: { cwd: string; env?: NodeJS.ProcessEnv }) => {
    const t0 = Date.now();
    const r = await runLogged(cmd, args, logFile, opts);
    if (r.code !== 0) throw new StepError(name, lastLines(r.tail) || `${cmd} exited ${r.code}`);
    log(`  ✔ ${name} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  };
  const guard = async (next: string) => {
    try {
      await assertHeld();
    } catch (err) {
      if (err instanceof LockLostError) throw new LostError(next, err.message);
      throw err;
    }
  };
  try {
    // Same image name and labels as CLK-2's builds, so a commit's image is built once and shared by every env.
    const exists = await runLogged("docker", ["image", "inspect", "--format", "{{.Id}}", image], logFile, { cwd: source });
    if (exists.code === 0) log(`  ✔ build: ${image} already exists, reused`);
    else {
      await step("build", "docker", ["build", "--tag", image, "--build-arg", `GIT_SHA=${tag}`, "--label", `org.opencontainers.image.revision=${sha}`, source], {
        cwd: source,
      });
    }
    // The commit's own migrator and migrations, against db-dev only (APP_ENV=development reads .env.development).
    await guard("migrate");
    await step("migrate", "pnpm", ["run", "db:migrate"], { cwd: source, env: childEnv({ APP_ENV: DEV.appEnv }) });
    await guard("memory");
    const memory = await applyLiveMemory(devComposeArgs().slice(1), "db-dev", log).catch((err: unknown) => {
      throw new StepError("memory", err instanceof Error ? err.message : String(err));
    });
    log(`  ✔ memory: ${memory}`);
    await guard("swap");
    await step("swap", "docker", [...devComposeArgs(), "--profile", DEV.service, "up", "--detach", "--no-deps", "--wait", "--wait-timeout", "120", DEV.service], {
      cwd: PROJECT_ROOT,
      env: childEnv({ [DEV.tagVar]: tag }),
    });
    const health = await waitServes(DEV.port, sha);
    log(`  ✔ health: ${health}`);
    return { result: "ok", note: `app-dev on ${image}`, log: logFile };
  } catch (err) {
    if (err instanceof LostError) return { result: "lost", failedStep: err.step, note: err.message, log: logFile };
    const failedStep = err instanceof StepError ? err.step : "deploy";
    return { result: "failed", failedStep, note: err instanceof Error ? err.message : String(err), log: logFile };
  }
}
