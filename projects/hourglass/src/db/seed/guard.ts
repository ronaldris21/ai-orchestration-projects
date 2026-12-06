const PROTECTED_PORTS: Readonly<Record<string, string>> = { "54322": "testing", "54323": "production" };
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Why a destructive seed must not run against this target, or null when it may. Development only: the APP_ENV is the
 * development one, the database is on this machine, and it is not the testing (54322) or production (54323) server.
 * The reason never contains the URL, which carries a password.
 */
export function seedBlockedReason(target: { appEnv: string | undefined; databaseUrl: string | undefined }): string | null {
  if (target.appEnv !== "development") {
    return `refusing to seed: it only runs with APP_ENV=development (got "${target.appEnv ?? ""}")`;
  }
  let url: URL;
  try {
    url = new URL(target.databaseUrl ?? "");
  } catch {
    return "refusing to seed: DATABASE_URL is missing or not a valid URL";
  }
  const protectedEnv = PROTECTED_PORTS[url.port];
  if (protectedEnv) return `refusing to seed: the database is on port ${url.port}, the ${protectedEnv} server`;
  if (!LOCAL_HOSTS.has(url.hostname)) return "refusing to seed: the database is not on this machine (expected localhost)";
  return null;
}
