import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { parseDocument } from "yaml";

export type Obj = Record<string, unknown>;

/**
 * `COMPOSE_INFRA_DIR` points the tests at a scratch copy of `infra/`, so a mutation can be shown to fail without editing
 * the real files. `pnpm pipeline ci` runs every stage with `CI=1` and inherits the shell, so there the variable is
 * refused: a leftover one would make the db-prod pin pass on a copy while `infra/` itself changed.
 */
export function infraDir(env: Record<string, string | undefined>): URL {
  const dir = env.COMPOSE_INFRA_DIR;
  if (!dir) return new URL("../../../infra/", import.meta.url);
  if (env.CI && !/^(0|false)$/i.test(env.CI)) throw new Error("COMPOSE_INFRA_DIR is set while CI is set: unset it, CI must read the real infra/");
  return pathToFileURL(`${dir.replace(/\/+$/, "")}/`);
}

export const INFRA = infraDir(process.env);
export const MAIN_COMPOSE = "docker-compose.yml";
export const APP_DEV_COMPOSE = "docker-compose.app-dev.yml";

/** Anchors and merge keys resolved by `yaml`; `problems` holds every parse error and warning (a tag it doesn't know). */
export function parseCompose(text: string): { js: Obj; problems: string[] } {
  const doc = parseDocument(text, { merge: true });
  return { js: doc.toJS() as Obj, problems: [...doc.errors, ...doc.warnings].map((e) => e.message) };
}

export const loadInfra = (name: string) => parseCompose(readFileSync(new URL(name, INFRA), "utf8"));

export const servicesOf = (js: Obj) => (js.services ?? {}) as Record<string, Obj>;

const BYTE_UNITS: Record<string, number> = { "": 1, b: 1, k: 1024, kb: 1024, m: 1024 ** 2, mb: 1024 ** 2, g: 1024 ** 3, gb: 1024 ** 3 };
const BYTE_KEYS = ["mem_limit", "memswap_limit", "mem_reservation"];

function toBytes(value: unknown, key: string): string {
  const m = /^(\d+)([a-z]*)$/i.exec(String(value));
  const unit = m ? BYTE_UNITS[m[2]!.toLowerCase()] : undefined;
  if (!m || unit === undefined) throw new Error(`${key}: unreadable size "${String(value)}"`);
  return String(Number(m[1]) * unit);
}

/**
 * The services of the main and app-dev infra files together, in the shape `docker compose config --format json` prints
 * and `desiredSettings` reads: byte sizes as byte strings. A service named in two files is refused (compose would merge
 * them; this parse does not).
 */
export function loadComposeServices(): { services: Record<string, Obj> } {
  const services: Record<string, Obj> = {};
  for (const file of [MAIN_COMPOSE, APP_DEV_COMPOSE]) {
    const { js, problems } = loadInfra(file);
    if (problems.length) throw new Error(`${file}: ${problems.join("; ")}`);
    for (const [svc, def] of Object.entries(servicesOf(js))) {
      if (svc in services) throw new Error(`service ${svc} is defined in more than one compose file`);
      services[svc] = { ...def };
      for (const key of BYTE_KEYS) if (key in def) services[svc]![key] = toBytes(def[key], `${svc}.${key}`);
    }
  }
  return { services };
}
