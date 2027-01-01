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
export function readEnvFile(env: AppEnv): Record<string, string> {
  const file = join(PROJECT_ROOT, `.env.${env}`);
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
 * migrateDatabase itself after the backup and rehearsal. HOURGLASS_DEPLOY=1 is a manual override that nothing sets.
 */
export function migrationBlockedReason(env: AppEnv, vars: Record<string, string | undefined>): string | null {
  if (env === "production" && vars.HOURGLASS_DEPLOY !== "1") {
    return "refusing to migrate production outside the deploy pipeline (pnpm run pipeline deploy --env production)";
  }
  return null;
}

/** A known value as it may be printed: a postgres address keeps all but its password, anything else is hidden whole. */
function masked(secret: string): string {
  const address = secret.replace(/^(postgres(?:ql)?:\/\/[^:/?#]*:).*@/s, "$1***@");
  return address === secret ? "***" : address;
}

/**
 * Hides any known secret values, plus the password in any postgres URL. Use on everything a script prints. The known values
 * go first, the longest before the rest: the pattern ends a password at its first `@`, and would leave what follows.
 */
export function maskSecrets(text: string, secrets: readonly string[] = knownSecrets()): string {
  let out = text;
  for (const s of secrets.filter((v) => v.length >= 6).sort((a, b) => b.length - a.length)) out = out.split(s).join(masked(s));
  return out.replace(/(postgres(?:ql)?:\/\/[^:/\s@]+:)[^@\s]+@/g, "$1***@");
}

const registered = new Set<string>();
/** A secret made at run time (a run role's password): maskSecrets hides it from here on. */
export function registerSecret(value: string): void {
  registered.add(value);
}

let cachedSecrets: string[] | undefined;
const knownSecrets = (): string[] => [...envSecrets(), ...adminUrlSecrets(), ...registered];

/** TEST_ADMIN_DATABASE_URL (db.ts) and its password, as written and as the client decodes it. Read each time: nothing caches it. */
function adminUrlSecrets(): string[] {
  const url = process.env.TEST_ADMIN_DATABASE_URL;
  if (!url) return [];
  const password = /:\/\/[^:/?#]*:([^/?#]*)@/.exec(url)?.[1] ?? "";
  try {
    return [url, password, decodeURIComponent(password)];
  } catch {
    return [url, password]; // not valid percent-encoding, so there is no decoded form
  }
}

function envSecrets(): string[] {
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
