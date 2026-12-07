// Platform guard for destructive scripts: only the local development database may be touched. It judges what the
// postgres.js client will really connect to, because the client lets the URL's query string (?host=, ?port=) and the
// PG* environment variables override the URL. Reasons never contain the URL, a password or an environment value.
import postgres from "postgres";

export const DEV_DB_PORT = 54321;
export const TESTING_DB_PORT = 54322;
/** Names of disposable databases on the testing server: `ci_<epoch ms>_<hex>` and `preview_<epoch ms>_<hex>`. */
export const THROWAWAY_DB_NAME = /^(ci|preview)_(\d{13})_[0-9a-f]{6}$/;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const PG_OVERRIDES = ["PGHOST", "PGHOSTADDR", "PGPORT", "PGSERVICE"] as const;

type ClientTarget = {
  host: readonly string[];
  port: readonly number[];
  database?: string | null;
  path?: string | false;
  socket?: unknown;
};

function networkProblem(target: ClientTarget, port: number, label: string): string | null {
  if (target.path || target.socket) return "the client connects through a unix socket or its own socket, which this guard cannot judge";
  const badPort = target.port.find((p) => p !== port);
  if (badPort !== undefined) return `the database is on port ${badPort}, not the ${label} port ${port}`;
  if (target.host.length === 0 || target.host.some((h) => !LOCAL_HOSTS.has(h))) {
    return "the database is not on this machine (expected localhost)";
  }
  return null;
}

const devProblem = (target: ClientTarget) => networkProblem(target, DEV_DB_PORT, "development");

function throwawayProblem(target: ClientTarget): string | null {
  const network = networkProblem(target, TESTING_DB_PORT, "testing");
  if (network) return network;
  if (!THROWAWAY_DB_NAME.test(target.database ?? "")) return "the database is not a throwaway ci_* or preview_* one";
  return null;
}

/** Why `url` is not the local development database, or null when it is. */
export function localDevTargetProblem(url: string | undefined): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url ?? "");
  } catch {
    return "DATABASE_URL is missing or not a valid URL";
  }
  const overridden = PG_OVERRIDES.find((name) => process.env[name] !== undefined && process.env[name] !== "");
  if (overridden) return `${overridden} is set in the environment and would override DATABASE_URL: unset it`;
  if (parsed.search !== "") return "DATABASE_URL has a query string, which can redirect the connection: remove it";
  if (!LOCAL_HOSTS.has(parsed.hostname)) return "the database is not on this machine (expected localhost)";
  if (parsed.port !== String(DEV_DB_PORT)) return `the database is on port ${parsed.port || "(none)"}, not the development port ${DEV_DB_PORT}`;
  const client = postgres(url ?? "", { max: 1 });
  void client.end();
  return devProblem(client.options);
}

/** Throws unless `url` is the local development database. */
export function assertLocalDevTarget(url: string | undefined): void {
  const problem = localDevTargetProblem(url);
  if (problem) throw new Error(`refusing: ${problem}`);
}

/** Throws unless the client is set to connect to the local development database. Reads the client's resolved options. */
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
