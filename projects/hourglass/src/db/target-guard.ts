// Platform guard for scripts that connect to a database they did not create: a URL must be within a DbTargetSpec (ports,
// hosts, names) or the call refuses. It judges what the postgres.js client will really connect to, because the client lets the URL's query string (?host=, ?port=) and the
// PG* environment variables override the URL. Reasons never contain the URL, a password or an environment value.
import postgres from "postgres";
import { PORTS } from "../config/ports";

export const DEV_DB_PORT = PORTS.db.development;
export const TESTING_DB_PORT = PORTS.db.testing;
/** Names of disposable databases on the testing server: `ci_<epoch ms>_<hex>` and `preview_<epoch ms>_<hex>`. */
export const THROWAWAY_DB_NAME = /^(ci|preview)_(\d{13})_[0-9a-f]{6}$/;
const LOCAL_HOSTS = ["localhost", "127.0.0.1", "::1"];
const PG_OVERRIDES = ["PGHOST", "PGHOSTADDR", "PGPORT", "PGSERVICE", "PGDATABASE", "PGUSER"] as const;
type Env = Readonly<Record<string, string | undefined>>;
const unbracket = (host: string) => host.replace(/^\[(.*)\]$/, "$1");

export type DbTargetSpec = {
  label: string;
  ports: readonly number[];
  hosts?: readonly string[];
  names?: readonly (string | RegExp)[];
  refusePorts?: readonly number[];
  refuseNames?: readonly RegExp[];
};

type ClientTarget = {
  host: readonly string[];
  port: readonly number[];
  database?: string | null;
  path?: string | false;
  socket?: unknown;
  connection?: Record<string, unknown>;
};

const DEV_SPEC: DbTargetSpec = { label: "the development", ports: [DEV_DB_PORT] };
const TESTING_NETWORK: DbTargetSpec = { label: "the testing", ports: [TESTING_DB_PORT] };
const nameAllowed = (spec: DbTargetSpec, name: string) => !spec.names || spec.names.some((n) => (typeof n === "string" ? n === name : n.test(name)));

function networkProblem(target: ClientTarget, spec: DbTargetSpec): string | null {
  if (target.path || target.socket) return "the client connects through a unix socket or its own socket, which this guard cannot judge";
  const badPort = target.port.find((p) => !spec.ports.includes(p));
  if (badPort !== undefined) return `the database is on port ${badPort}, not ${spec.label} port ${spec.ports.join(" or ")}`;
  const hosts = (spec.hosts ?? LOCAL_HOSTS).map(unbracket);
  if (target.host.length === 0 || target.host.some((h) => !hosts.includes(unbracket(h)))) return "the database is not on this machine (expected localhost)";
  if (target.host.length > 1) return "the client would try more than one host";
  return null;
}

export function dbClientProblem(client: { options: ClientTarget }, spec: DbTargetSpec): string | null {
  const o = client.options;
  const network = networkProblem(o, spec);
  if (network) return network;
  if (o.database != null && !nameAllowed(spec, o.database)) return `the database name is not one ${spec.label} allows`;
  return null;
}

const devProblem = (target: ClientTarget) => networkProblem(target, DEV_SPEC);

function throwawayProblem(target: ClientTarget): string | null {
  const network = networkProblem(target, TESTING_NETWORK);
  if (network) return network;
  if (!THROWAWAY_DB_NAME.test(target.database ?? "")) return "the database is not a throwaway ci_* or preview_* one";
  return null;
}

const isSet = (v: string | undefined) => v !== undefined && v !== "";

function overrideProblem(url: string, parsed: URL, env: Env): string | null {
  const overridden = PG_OVERRIDES.find((name) => isSet(env[name]));
  if (overridden) return `${overridden} is set in the environment and would override DATABASE_URL: unset it`;
  const authority = /^[a-z][a-z0-9+.-]*:\/\/([^/?#]*)/i.exec(url)?.[1] ?? "";
  if (authority.slice(authority.lastIndexOf("@") + 1).includes(",")) return "DATABASE_URL names more than one host";
  if (parsed.pathname.includes("%")) return "DATABASE_URL has a percent-encoded database name, which the client decodes differently";
  if (parsed.search !== "" || parsed.hash !== "") return "DATABASE_URL has a query string or fragment, which can redirect the connection: remove it";
  return null;
}

const portOf = (parsed: URL) => (parsed.port === "" ? Number.NaN : Number(parsed.port));

function refusedProblem(parsed: URL, spec: DbTargetSpec): string | null {
  if (spec.refusePorts?.includes(portOf(parsed))) return `the database is on port ${parsed.port}, which is never allowed here`;
  const refused = spec.refuseNames?.find((r) => r.test(parsed.pathname.slice(1)));
  return refused ? `the database name matches ${refused.source}, which is always refused` : null;
}

function allowedProblem(parsed: URL, spec: DbTargetSpec): string | null {
  if (!(spec.hosts ?? LOCAL_HOSTS).map(unbracket).includes(unbracket(parsed.hostname))) return "the database is not on this machine (expected localhost)";
  if (!spec.ports.includes(portOf(parsed))) return `the database is on port ${parsed.port || "(none)"}, not ${spec.label} port ${spec.ports.join(" or ")}`;
  return nameAllowed(spec, parsed.pathname.slice(1)) ? null : `the database name is not one ${spec.label} allows`;
}

function clientProblem(url: string, parsed: URL, spec: DbTargetSpec): string | null {
  let client: ReturnType<typeof postgres>;
  try {
    client = postgres(url, { max: 1 });
  } catch {
    return "the client library cannot read DATABASE_URL";
  }
  void client.end();
  const o = client.options as ClientTarget;
  const agrees = o.host.length === 1 && unbracket(o.host[0] ?? "") === unbracket(parsed.hostname) && o.port.length === 1 && o.port[0] === Number(parsed.port) && o.database === parsed.pathname.slice(1);
  if (!agrees) return "the client library would connect somewhere other than DATABASE_URL says";
  if (["database", "user", "options"].some((k) => o.connection && k in o.connection)) return "DATABASE_URL carries connection settings that override the database or user";
  return dbClientProblem({ options: o }, spec);
}

/**
 * Why `url` is not within `spec`, or null. Checked in order: it parses as a postgres URL; nothing (PG* variables, a second
 * host, `%` in the path, a query string or fragment) lets the client connect somewhere the URL does not say; the
 * always-refused ports and names, then the allow rules; last, the client library's own reading of the URL must agree.
 * Reasons never contain the URL, a password or an env value.
 */
export function dbTargetProblem(url: string | undefined, spec: DbTargetSpec, env: Env = process.env): string | null {
  const text = url ?? "";
  let parsed: URL;
  try {
    parsed = new URL(text);
  } catch {
    return "DATABASE_URL is missing or not a valid URL";
  }
  if (!/^postgres(ql)?:$/.test(parsed.protocol)) return "DATABASE_URL is not a postgres:// URL";
  return overrideProblem(text, parsed, env) ?? refusedProblem(parsed, spec) ?? allowedProblem(parsed, spec) ?? clientProblem(text, parsed, spec);
}

export function assertDbTarget(url: string | undefined, spec: DbTargetSpec, env: Env = process.env): void {
  const problem = dbTargetProblem(url, spec, env);
  if (problem) throw new Error(`refusing: ${problem}`);
}

/** Why `url` is not the local development database, or null. Judged by the shared URL and client checks. */
export const localDevTargetProblem = (url: string | undefined): string | null => dbTargetProblem(url, DEV_SPEC);

/** Throws `refusing: <reason>` unless `url` is the local development database. */
export function assertLocalDevTarget(url: string | undefined): void {
  assertDbTarget(url, DEV_SPEC);
}

/** Throws unless the client's resolved host, port and socket settings are the local development database's. */
export function assertLocalDevClient(client: { options: ClientTarget }): void {
  const problem = devProblem(client.options);
  if (problem) throw new Error(`refusing: ${problem}`);
}

/**
 * Throws unless the client is set to connect to the local development database or to a throwaway `ci_*`/`preview_*`
 * database on the testing server. For writes that add rows without emptying anything.
 */
export function assertDevOrThrowawayClient(client: { options: ClientTarget }): void {
  const dev = devProblem(client.options);
  if (!dev) return;
  const throwaway = throwawayProblem(client.options);
  if (!throwaway) return;
  throw new Error(`refusing: ${dev}; it is not a throwaway database either (${throwaway})`);
}
