// Asks the registry about this project's lockfile (CLK-249). pnpm has many settings and hooks that drop advisories from
// its report, in the project, the user's folders and the environment, so `pnpm audit` runs where none of them exist:
// a throwaway folder with only the lockfile, and an environment built from nothing. audit-run.test.ts plants each one.
import { execFile } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { CONTROL, auditProblems, controlProblems } from "./audit";
import { registerCleanup } from "./cleanup";

export const REGISTRY = "https://registry.npmjs.org/";

/** Nothing is inherited but PATH. COREPACK_HOME only says where the already downloaded pnpm is. */
function isolatedEnv(dir: string): NodeJS.ProcessEnv {
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    HOME: dir,
    XDG_CONFIG_HOME: join(dir, "config"),
    XDG_CACHE_HOME: join(dir, "cache"),
    XDG_DATA_HOME: join(dir, "data"),
    XDG_STATE_HOME: join(dir, "state"),
    COREPACK_HOME: join(userInfo().homedir, ".cache", "node", "corepack"),
    COREPACK_ENABLE_DOWNLOAD_PROMPT: "0",
  };
  return env as NodeJS.ProcessEnv;
}

/** The text of `pnpm audit --json`. The exit code says nothing here (1 on any advisory), the output does. */
async function report(project: string, registry: string, fetchRetries?: number): Promise<string> {
  const dir = mkdtempSync(join(tmpdir(), "audit-"));
  const remove = () => rmSync(dir, { recursive: true, force: true });
  const unregister = registerCleanup(remove);
  try {
    copyFileSync(join(project, "pnpm-lock.yaml"), join(dir, "pnpm-lock.yaml"));
    const { packageManager } = JSON.parse(readFileSync(join(project, "package.json"), "utf8")) as { packageManager: string };
    writeFileSync(join(dir, "package.json"), JSON.stringify({ private: true, packageManager }));
    // Makes this folder its own workspace, so pnpm looks no further up. The lockfile needs nothing else from it.
    writeFileSync(join(dir, "pnpm-workspace.yaml"), "packages: []\n");
    const args = ["audit", "--json", "--audit-level=info", "--optional", "--ignore-pnpmfile", `--registry=${registry}`];
    if (fetchRetries !== undefined) args.push(`--config.fetch-retries=${fetchRetries}`);
    return await new Promise((resolve) => {
      execFile("pnpm", args, { cwd: dir, env: isolatedEnv(dir), timeout: 120_000, maxBuffer: 64 * 1024 * 1024 }, (error, stdout, stderr) =>
        resolve(stdout || `${error?.message ?? ""}\n${stderr}`),
      );
    });
  } finally {
    unregister();
    remove();
  }
}

async function askOnce(registry: string): Promise<string[]> {
  try {
    const res = await fetch(new URL("-/npm/v1/security/advisories/bulk", registry), {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(CONTROL), signal: AbortSignal.timeout(30_000),
    });
    return controlProblems(res.status, await res.text());
  } catch (err) {
    const { message, cause } = err as Error & { cause?: { code?: string; message?: string } };
    return controlProblems(0, `${message}: ${cause?.code ?? ""} ${cause?.message ?? ""}`);
  }
}

/** A clean reply is `{}`, so only a second question, about a known advisory, shows that the registry answers at all. */
export async function askControl(registry: string): Promise<string[]> {
  const first = await askOnce(registry);
  return first.length ? askOnce(registry) : first;
}

/** `problems` fail the stage. The allow list is the only thing read from the project besides the two manifests. */
export async function checkAudit(project: string, registry: string, now: Date, { fetchRetries }: { fetchRetries?: number } = {}) {
  const allow = readFileSync(join(project, "audit-allow.json"), "utf8");
  const result = auditProblems(await report(project, registry, fetchRetries), allow, now);
  if (!result.problems.length) result.problems.push(...(await askControl(registry)));
  return result;
}
