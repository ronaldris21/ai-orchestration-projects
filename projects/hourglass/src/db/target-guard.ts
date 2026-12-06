// Platform guard for destructive scripts: only the local development database may be touched. It judges what the
// postgres.js client will really connect to, because the client lets the URL's query string (?host=, ?port=) and the
// PG* environment variables override the URL. Reasons never contain the URL, a password or an environment value.
import postgres from "postgres";

export const DEV_DB_PORT = 54321;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);
const PG_OVERRIDES = ["PGHOST", "PGHOSTADDR", "PGPORT", "PGSERVICE"] as const;

type ClientTarget = { host: readonly string[]; port: readonly number[] };

function hostsAndPorts(target: ClientTarget): string | null {
  const badPort = target.port.find((p) => p !== DEV_DB_PORT);
  if (badPort !== undefined) return `the database is on port ${badPort}, not the development port ${DEV_DB_PORT}`;
  if (target.host.length === 0 || target.host.some((h) => !LOCAL_HOSTS.has(h))) {
    return "the database is not on this machine (expected localhost)";
  }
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
  return hostsAndPorts(client.options);
}

/** Throws unless `url` is the local development database. */
export function assertLocalDevTarget(url: string | undefined): void {
  const problem = localDevTargetProblem(url);
  if (problem) throw new Error(`refusing: ${problem}`);
}

/** Throws unless the client is set to connect to the local development database. Reads the client's resolved options. */
export function assertLocalDevClient(client: { options: ClientTarget }): void {
  const problem = hostsAndPorts(client.options);
  if (problem) throw new Error(`refusing: ${problem}`);
}
