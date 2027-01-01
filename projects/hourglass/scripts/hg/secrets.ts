import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseEnv } from "node:util";
import { PROJECT_ROOT, settingsFolders } from "../lib/env";
import { PASSWORD_VAR } from "./personas";

/** Env keys whose values are secrets. Every value in `.env.personas` counts, whatever its key. */
const SECRET_KEY = /PASS|SECRET|TOKEN|KEY|PRIVATE|CREDENTIAL|DATABASE_URL/i;

/** The secret values in one parsed env file: secret-named keys, and the password inside any URL that carries one. */
export function secretValues(vars: Record<string, string | undefined>, everyKey = false): string[] {
  const out: string[] = [];
  for (const [k, v] of Object.entries(vars)) {
    if (!v) continue;
    if (everyKey || SECRET_KEY.test(k)) out.push(v);
    const password = /^[a-z][a-z0-9+.-]*:\/\/[^:/@\s]*:([^@\s]+)@/i.exec(v)?.[1];
    if (password) out.push(password, decodeURIComponent(password));
  }
  return out;
}

/**
 * Known secrets: values from the gitignored env files (`.env.personas` and every `.env.*` but `.env.example`, which is
 * committed) of this checkout and the main checkout (a slot lacks some of them), plus `PERSONA_PASSWORD` from the
 * environment. hg scrubs each from everything it prints and writes. The list itself is never printed.
 */
export function knownSecrets(root = PROJECT_ROOT, env: Record<string, string | undefined> = process.env): string[] {
  const found = new Set<string>();
  for (const folder of settingsFolders(root)) {
    const files = existsSync(folder) ? readdirSync(folder).filter((f) => /^\.env(\..+)?$/.test(f) && f !== ".env.example") : [];
    for (const file of files) {
      let vars: Record<string, string | undefined>;
      try {
        vars = parseEnv(readFileSync(join(folder, file), "utf8"));
      } catch {
        continue;
      }
      for (const v of secretValues(vars, file === ".env.personas")) found.add(v);
    }
  }
  if (env[PASSWORD_VAR]) found.add(env[PASSWORD_VAR]);
  return [...found];
}
