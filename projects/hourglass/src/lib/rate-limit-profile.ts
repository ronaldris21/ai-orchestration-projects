// Which sign-up limits the server runs with. Read once from the environment at boot (src/instrumentation.ts), never
// from a request, so no client can pick it.
//
// - "standard": the real limits. The default, and the only profile testing and production may run.
// - "e2e": a much higher sign-up limit for throwaway servers (`pnpm test:e2e`, `pnpm pipeline preview`), whose whole
//   life is one test run. Login limits are the same in both profiles, so the failed-login delay is still tested.

export type RateLimitProfile = "standard" | "e2e";

/** APP_ENVs of the throwaway servers that scripts/lib/server.ts starts. Nothing long-lived runs with these. */
const THROWAWAY_ENVS = ["e2e", "preview"];

export function rateLimitProfile(env: Readonly<Record<string, string | undefined>>): RateLimitProfile {
  const value = env.AUTH_RATE_LIMIT_PROFILE;
  if (value === undefined || value === "") return "standard";
  if (value !== "e2e") throw new Error(`AUTH_RATE_LIMIT_PROFILE must be unset or "e2e"; got "${value}".`);
  if (!THROWAWAY_ENVS.includes(env.APP_ENV ?? "")) {
    throw new Error(
      `AUTH_RATE_LIMIT_PROFILE=e2e raises the sign-up limit and is only for throwaway e2e and preview servers; ` +
        `refusing to start with APP_ENV=${env.APP_ENV ?? "(unset)"}. Unset AUTH_RATE_LIMIT_PROFILE.`,
    );
  }
  return "e2e";
}
