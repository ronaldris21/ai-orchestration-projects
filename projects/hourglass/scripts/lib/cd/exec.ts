// Shared I/O for continuous deploy: git, paths shared by every worktree, masked command logs, health probes.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { killGroupOnAbort, killGroupOnCleanup } from "../cleanup";
import { PROJECT_ROOT, maskSecrets } from "../env";

export const git = (args: string[], cwd = PROJECT_ROOT) =>
  execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "pipe"] }).toString().trim();
export const gitOk = (args: string[], cwd = PROJECT_ROOT) => spawnSync("git", args, { cwd, stdio: "ignore" }).status === 0;

/** The repository's main checkout (from the shared git dir), whichever worktree this runs in. */
export const mainCheckout = () => dirname(git(["rev-parse", "--path-format=absolute", "--git-common-dir"]));
/** This project's path inside a checkout, e.g. "projects/hourglass". */
export const projectPrefix = () => git(["rev-parse", "--show-prefix"]).replace(/\/$/, "");
/** The project folder in the main checkout. Logs, deploys.tsv and env files are shared from here, like the locks. */
export const sharedProjectDir = () => join(mainCheckout(), projectPrefix());

export const cdPaths = () => {
  const ai = join(sharedProjectDir(), ".ai-setup");
  return { runs: join(ai, "runs", "cd"), deploys: join(ai, "deploys.tsv") };
};

/** Env for child commands: this process's env without app or database settings, so a child reads only its own .env. */
export function childEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: "1", CI: "1" };
  for (const k of Object.keys(env)) {
    if (/^(APP_ENV|APP_URL|APP_PORT|DATABASE_URL|POSTGRES_.*|BETTER_AUTH_.*|HOURGLASS_.*|FORCE_COLOR|npm_.*|PNPM_.*)$/.test(k)) delete env[k];
  }
  return { ...env, ...extra };
}

export type Logged = { code: number; tail: string };

/**
 * Runs a command, appending its masked output to `logFile`. Nothing raw reaches the terminal. `group` gives it its own
 * process group, which SIGINT/SIGTERM/SIGHUP to this process kill before any earlier cleanup (a lock release) runs.
 * `signal` (with `group`) kills that group when it aborts.
 */
export function runLogged(cmd: string, args: string[], logFile: string, opts: { cwd: string; env?: NodeJS.ProcessEnv; group?: boolean; signal?: AbortSignal }): Promise<Logged> {
  mkdirSync(dirname(logFile), { recursive: true });
  appendFileSync(logFile, maskSecrets(`\n$ ${cmd} ${args.join(" ")}   (in ${opts.cwd})\n`));
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd: opts.cwd, env: opts.env ?? childEnv(), stdio: ["ignore", "pipe", "pipe"], detached: opts.group });
    if (opts.group) killGroupOnCleanup(child);
    if (opts.group && opts.signal) killGroupOnAbort(child, opts.signal);
    let out = "";
    const take = (c: Buffer) => {
      const text = maskSecrets(c.toString());
      out = (out + text).slice(-8000);
      appendFileSync(logFile, text);
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    child.on("error", (err) => {
      appendFileSync(logFile, maskSecrets(`spawn failed: ${err.message}\n`));
      resolve({ code: 127, tail: err.message });
    });
    child.on("close", (code) => resolve({ code: code ?? 1, tail: out }));
  });
}

/** The last non-empty lines of a command's output, for a one-line failure note. */
export const lastLines = (text: string, n = 2) =>
  text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(-n)
    .join(" | ")
    .slice(0, 300);

/** The commit an app serves (`version` from /api/health), or null when it doesn't answer. */
export async function servedVersion(port: number): Promise<string | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(3000) });
    const body = (await res.json()) as { version?: unknown };
    return typeof body.version === "string" && body.version ? body.version : null;
  } catch {
    return null;
  }
}
