// Variables the release gate's Playwright child must never see. Shared by the deploy (which builds the child's env
// without them) and the e2e globalSetup (which refuses to run if one reaches it). Imports nothing, so the setup can load
// it from a `git archive` export.
export const FORBIDDEN_ENV: readonly (string | RegExp)[] = [
  "DOCKER_HOST",
  "DOCKER_CONTEXT",
  "DOCKER_CONFIG",
  "DATABASE_URL",
  "NODE_OPTIONS",
  "SSH_AUTH_SOCK",
  "GH_TOKEN",
  "GITHUB_TOKEN",
  "HGPROD_SANDBOX",
  /^PG/,
  /^HOURGLASS_/,
];

/** The names in `env` that are forbidden and set. */
export const forbiddenEnvNames = (env: Readonly<Record<string, string | undefined>>): string[] =>
  Object.keys(env).filter((k) => env[k] !== undefined && FORBIDDEN_ENV.some((f) => (typeof f === "string" ? f === k : f.test(k))));
