// Environment helpers for scripts (pipeline, migrate, tests). Never print values read from .env files.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

export const PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

export const APP_ENVS = ["development", "testing", "production"] as const;
export type AppEnv = (typeof APP_ENVS)[number];

export function isAppEnv(value: string): value is AppEnv {
  return (APP_ENVS as readonly string[]).includes(value);
}

/**
 * `localhost` resolves to ::1 first, but compose publishes the database ports on 127.0.0.1 only, and 54321-54323 are in
 * the OS's ephemeral source-port range. A dial to [::1]:54322 that is given source port 54322 has no listener to refuse
 * it and connects to itself, so the client reads its own startup message back as a PROTOCOL_ERROR (CLK-167). The literal
 * address has a listener, and the kernel never hands out a source port a listener holds.
 */
export function loopbackDatabaseUrl(url: string): string {
  return url.replace(/^(postgres(?:ql)?:\/\/(?:[^/?#]*@)?)localhost(?=[:/?#]|$)/i, "$1127.0.0.1");
}

/** Reads `.env.<env>` without touching process.env. A `localhost` DATABASE_URL comes back with the host 127.0.0.1. */
export function readEnvFile(env: AppEnv, folder = PROJECT_ROOT): Record<string, string> {
  const file = join(folder, `.env.${env}`);
  if (!existsSync(file)) throw new Error(`missing ${file} (copy it from the main checkout)`);
  const parsed = parseEnv(readFileSync(file, "utf8"));
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed)) if (v !== undefined) out[k] = k === "DATABASE_URL" ? loopbackDatabaseUrl(v) : v;
  return out;
}

/** Loads `.env.<APP_ENV>` into process.env. Variables already set in the shell win. */
export function loadAppEnv(fallback: AppEnv = "development"): AppEnv {
  const env = process.env.APP_ENV ?? fallback;
  if (!isAppEnv(env)) throw new Error(`APP_ENV must be one of ${APP_ENVS.join(", ")}; got "${env}"`);
  for (const [k, v] of Object.entries(readEnvFile(env))) process.env[k] ??= v;
  process.env.APP_ENV = env;
  return env;
}

/**
 * Why `pnpm db:migrate` must not run, or null. Production migrates only inside `pnpm pipeline deploy`, which calls
 * runMigrations itself after the backup and rehearsal. HOURGLASS_DEPLOY=1 is a manual override that nothing sets.
 */
export function migrationBlockedReason(env: AppEnv, vars: Record<string, string | undefined>): string | null {
  if (env === "production" && vars.HOURGLASS_DEPLOY !== "1") {
    return "refusing to migrate production outside the deploy pipeline (pnpm run pipeline deploy --env production)";
  }
  return null;
}

/**
 * The folders whose settings files hold values to mask: `root`, and the same project folder in the main checkout, which
 * has the files a worktree slot is not given. Only itself where git can't answer. Not from cd/exec.ts, which imports us.
 */
export function settingsFolders(root = PROJECT_ROOT): string[] {
  try {
    const out = execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir", "--show-prefix"], { cwd: root, stdio: ["ignore", "pipe", "ignore"] });
    const [common = "", prefix = ""] = out.toString().split("\n");
    return [...new Set([root, join(dirname(common), prefix, ".")])];
  } catch {
    return [root];
  }
}

/** Hides the password in any postgres URL, plus any known secret values. Use on everything a script prints. */
export function maskSecrets(text: string, secrets: readonly string[] = (cachedSecrets ??= settingsSecrets())): string {
  let out = text.replace(/(postgres(?:ql)?:\/\/[^:/\s@]+:)[^@\s]+@/g, "$1***@");
  for (const s of secrets) if (s.length >= 6) out = out.split(s).join("***");
  return out;
}

let cachedSecrets: string[] | undefined;
/** What maskSecrets hides by default: the secrets in the settings files of settingsFolders(root). Never print them. */
export function settingsSecrets(root = PROJECT_ROOT): string[] {
  const keys = ["POSTGRES_PASSWORD", "BETTER_AUTH_SECRET", "DATABASE_URL"];
  const found = new Set<string>();
  for (const folder of settingsFolders(root)) {
    for (const env of APP_ENVS) {
      try {
        const vars = readEnvFile(env, folder);
        for (const k of keys) if (vars[k]) found.add(vars[k]);
      } catch {
        // env file missing: nothing to mask from it
      }
    }
  }
  return [...found];
}
