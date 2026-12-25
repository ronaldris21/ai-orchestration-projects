// Where this app is served and what its session cookie is called. Pure, with no "server-only": the proxy and the
// auth config both import it, so they can never disagree about the cookie name or the allowed hosts.

export const LOOPBACK_HOSTNAMES: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The cookies the unprefixed config (`cookiePrefix: "hourglass"`) set. The host gate expires them where it redirects. */
export const LEGACY_COOKIE_NAMES: readonly string[] = ["hourglass.session_token", "hourglass.session_data", "hourglass.dont_remember"];

type Env = Readonly<Record<string, string | undefined>>;

/** `BETTER_AUTH_URL ?? APP_URL`, parsed. Null when neither is set or the value is not a URL. */
export function appBaseUrl(env: Env): URL | null {
  const raw = env.BETTER_AUTH_URL ?? env.APP_URL;
  if (!raw) return null;
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/** The configured host, plus its loopback twins on the same port when the configured host is itself a loopback literal. */
export function allowedHosts(base: URL): string[] {
  const hosts = new Set([base.host.toLowerCase()]);
  if (LOOPBACK_HOSTNAMES.has(base.hostname)) {
    for (const name of LOOPBACK_HOSTNAMES) hosts.add(`${name}${base.port ? `:${base.port}` : ""}`);
  }
  return [...hosts];
}

/** Origins better-auth accepts for its own checks: one per allowed host. */
export function trustedOrigins(base: URL | null): string[] {
  return base ? allowedHosts(base).map((host) => `${base.protocol}//${host}`) : [];
}

/** Whether a request's `Origin` header is one this app is served on. A missing one is refused: a browser sends it with every POST. */
export function ownOrigin(origin: string | null, env: Env): boolean {
  return origin !== null && trustedOrigins(appBaseUrl(env)).includes(origin);
}

const ENV_NAME = /^[a-z][a-z0-9-]{0,31}$/;

/** `hourglass-<APP_ENV>`: each environment's session cookie has its own name, so one login never replaces another's. */
export function sessionCookiePrefix(appEnv: string | undefined): string {
  return appEnv !== undefined && ENV_NAME.test(appEnv) ? `hourglass-${appEnv}` : "hourglass-unknown";
}
