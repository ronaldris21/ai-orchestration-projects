// The one shared password for seeded logins, kept in the gitignored `.env.personas`. Nothing here prints it.
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomInt } from "node:crypto";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { PROJECT_ROOT } from "./env";

export const PERSONAS_FILE = join(PROJECT_ROOT, ".env.personas");
const KEY = "PERSONA_PASSWORD";
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
const LENGTH = 24;
const MIN_LENGTH = 8;

export function generatePersonaPassword(): string {
  return Array.from({ length: LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
}

function passwordIn(file: string): string | undefined {
  if (!existsSync(file)) return undefined;
  const value = parseEnv(readFileSync(file, "utf8"))[KEY];
  return value ? value : undefined;
}

/**
 * Makes sure `file` holds a PERSONA_PASSWORD, mode 600. An existing password is kept, because logins that were already
 * seeded with it must keep working. Returns what it did.
 */
export function initPersonasFile(file: string = PERSONAS_FILE): "created" | "kept" {
  if (passwordIn(file)) {
    chmodSync(file, 0o600);
    return "kept";
  }
  const existing = existsSync(file) ? readFileSync(file, "utf8") : "";
  const prefix = existing === "" || existing.endsWith("\n") ? existing : `${existing}\n`;
  writeFileSync(file, `${prefix}${KEY}=${generatePersonaPassword()}\n`, { mode: 0o600 });
  chmodSync(file, 0o600);
  return "created";
}

/** The shared password: from the environment if it is already set (a sourced `.env.personas`), else from the file. */
export function readPersonaPassword(opts: { file?: string; env?: Record<string, string | undefined> } = {}): string {
  const file = opts.file ?? PERSONAS_FILE;
  const value = (opts.env ?? process.env)[KEY] || passwordIn(file);
  if (value === undefined) {
    if (!existsSync(file)) throw new Error(`.env.personas is missing: run \`pnpm personas:init\` to create it`);
    throw new Error(`.env.personas has no ${KEY}: run \`pnpm personas:init\` to add one`);
  }
  if (value.length < MIN_LENGTH) throw new Error(`${KEY} must be at least ${MIN_LENGTH} characters (the login form's minimum)`);
  return value;
}
