import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseEnv } from "node:util";
import { PROJECT_ROOT } from "../lib/env";

export type Persona = { persona: string; email: string; workspace: string };

export const PERSONAS_DOC = join(PROJECT_ROOT, "docs", "personas.md");
export const PERSONAS_ENV = join(PROJECT_ROOT, ".env.personas");
export const PASSWORD_VAR = "PERSONA_PASSWORD";

/** Rows of the login table in docs/personas.md: `| \`<path>/<persona>.md\` | \`<email>\` | <workspace> | ... |`. */
export function parsePersonas(markdown: string): Persona[] {
  const rows: Persona[] = [];
  for (const line of markdown.split("\n")) {
    const cells = line.split("|").map((c) => c.trim());
    const file = /^`([^`]+\.md)`$/.exec(cells[1] ?? "")?.[1];
    const email = /^`([^`@\s]+@[^`\s]+)`$/.exec(cells[2] ?? "")?.[1];
    if (file && email) rows.push({ persona: basename(file, ".md"), email, workspace: cells[3] ?? "" });
  }
  return rows;
}

/** A persona name (`freelancer`) or the local part of its email (`security-a`) to its login email. */
export function resolvePersona(rows: Persona[], key: string): { ok: true; email: string } | { ok: false; error: string } {
  const k = key.toLowerCase();
  const byLocal = rows.filter((r) => r.email.split("@")[0].toLowerCase() === k);
  const matches = byLocal.length > 0 ? byLocal : rows.filter((r) => r.persona.toLowerCase() === k);
  if (matches.length === 1) return { ok: true, email: matches[0].email };
  if (matches.length > 1) return { ok: false, error: `persona "${key}" is ambiguous: use one of ${matches.map((m) => m.email).join(", ")}` };
  const known = [...new Set(rows.map((r) => r.persona))].join(", ");
  return { ok: false, error: `unknown persona "${key}" (known: ${known || "none; docs/personas.md has no table"})` };
}

export type PasswordSource = "env" | ".env.personas";

/** Where PERSONA_PASSWORD comes from: the shell first, then the gitignored .env.personas. The value never leaves this module's callers' memory. */
export function findPassword(env: Record<string, string | undefined> = process.env, file = PERSONAS_ENV): { value: string; source: PasswordSource } | null {
  const fromEnv = env[PASSWORD_VAR];
  if (fromEnv) return { value: fromEnv, source: "env" };
  if (!existsSync(file)) return null;
  const fromFile = parseEnv(readFileSync(file, "utf8"))[PASSWORD_VAR];
  return fromFile ? { value: fromFile, source: ".env.personas" } : null;
}

export const MISSING_PASSWORD = `${PASSWORD_VAR} is not set: add it to projects/hourglass/.env.personas (gitignored) or export it`;
