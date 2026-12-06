// Environment helpers for scripts (pipeline, migrate, tests). Never print values read from .env files.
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

/** Reads `.env.<env>` without touching process.env. */
export function readEnvFile(env: AppEnv): Record<string, string> {
  const file = join(PROJECT_ROOT, `.env.${env}`);
  if (!existsSync(file)) throw new Error(`missing ${file} (copy it from the main checkout)`);
  const parsed = parseEnv(readFileSync(file, "utf8"));
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed)) if (v !== undefined) out[k] = v;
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
    return "refusing to migrate production outside the deploy pipeline (pnpm pipeline deploy)";
  }
  return null;
}

/** Hides the password in any postgres URL, plus any known secret values. Use on everything a script prints. */
export function maskSecrets(text: string, secrets: readonly string[] = knownSecrets()): string {
  let out = text.replace(/(postgres(?:ql)?:\/\/[^:/\s@]+:)[^@\s]+@/g, "$1***@");
  for (const s of secrets) if (s.length >= 6) out = out.split(s).join("***");
  return out;
}

let cachedSecrets: string[] | undefined;
function knownSecrets(): string[] {
  if (cachedSecrets) return cachedSecrets;
  const keys = ["POSTGRES_PASSWORD", "BETTER_AUTH_SECRET", "DATABASE_URL"];
  const found = new Set<string>();
  for (const env of APP_ENVS) {
    try {
      const vars = readEnvFile(env);
      for (const k of keys) if (vars[k]) found.add(vars[k]);
    } catch {
      // env file missing: nothing to mask from it
    }
  }
  cachedSecrets = [...found];
  return cachedSecrets;
}
