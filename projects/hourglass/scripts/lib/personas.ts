// The secrets for seeded logins, kept in the gitignored `.env.personas`: PERSONA_PASSWORD is shared by every client
// login, SMOKE_PASSWORD belongs to the deploy smoke's service login. Nothing here prints either.
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomInt } from "node:crypto";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { PROJECT_ROOT } from "./env";

export const PERSONAS_FILE = join(PROJECT_ROOT, ".env.personas");
export type PersonaSecretKey = "PERSONA_PASSWORD" | "SMOKE_PASSWORD";
const KEYS: readonly PersonaSecretKey[] = ["PERSONA_PASSWORD", "SMOKE_PASSWORD"];
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const LENGTH = 24;
const MIN_LENGTH = 8;

export function generatePersonaPassword(): string {
  return Array.from({ length: LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
}

function secretIn(file: string, key: PersonaSecretKey): string | undefined {
  if (!existsSync(file)) return undefined;
  const value = parseEnv(readFileSync(file, "utf8"))[key];
  return value ? value : undefined;
}

/**
 * Makes sure `file` holds a value for each key, mode 600. An existing value is kept, because logins that were already
 * seeded with it must keep working. Returns which keys it created and which it kept (never a value).
 */
export function initPersonasFile(file: string = PERSONAS_FILE): { created: PersonaSecretKey[]; kept: PersonaSecretKey[] } {
  const kept = KEYS.filter((k) => secretIn(file, k));
  const created = KEYS.filter((k) => !kept.includes(k));
  if (created.length > 0) {
    const existing = existsSync(file) ? readFileSync(file, "utf8") : "";
    const prefix = existing === "" || existing.endsWith("\n") ? existing : `${existing}\n`;
    writeFileSync(file, `${prefix}${created.map((k) => `${k}=${generatePersonaPassword()}\n`).join("")}`, { mode: 0o600 });
  }
  chmodSync(file, 0o600);
  return { created, kept };
}

/** A secret: from the environment if it is already set (a sourced `.env.personas`), else from the file. Pass `env: {}` to read the file only. */
export function readPersonaSecret(key: PersonaSecretKey, opts: { file?: string; env?: Record<string, string | undefined> } = {}): string {
  const file = opts.file ?? PERSONAS_FILE;
  const value = (opts.env ?? process.env)[key] || secretIn(file, key);
  if (value === undefined) {
    if (!existsSync(file)) throw new Error(`.env.personas is missing: run \`pnpm personas:init\` to create it`);
    throw new Error(`.env.personas has no ${key}: run \`pnpm personas:init\` to add one`);
  }
  if (value.length < MIN_LENGTH) throw new Error(`${key} must be at least ${MIN_LENGTH} characters (the login form's minimum)`);
  return value;
}

export const readPersonaPassword = (opts: { file?: string; env?: Record<string, string | undefined> } = {}): string => readPersonaSecret("PERSONA_PASSWORD", opts);
