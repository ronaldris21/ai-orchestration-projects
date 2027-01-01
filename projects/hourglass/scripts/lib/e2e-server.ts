// The app settings of every server the e2e suite runs against, beyond its own URL, secret and database: CI's
// `.next/standalone` server (server.ts) and the deploy's release gate, the release image in a container
// (deploy/docker.ts). Both read them from here, so the suite meets the same app in both. `e2e-server.test.ts` fails
// when either side adds a setting the other lacks (CLK-180).
export const E2E_SERVER_SETTINGS = {
  NODE_ENV: "production",
  HOURGLASS_CSP: "enforce",
  EMAIL_TRANSPORT: "mailbox", // a spec reads what the app sent at /api/mailbox (tests/e2e/fixtures/mailbox.ts)
} as const;

/** How CI's e2e runs start their server (scripts/e2e.ts, tests/e2e/error-logging.spec.ts); the release gate takes its APP_ENV from here. */
export const CI_E2E_SERVER = { appEnv: "e2e", rateLimitProfile: "e2e" } as const;

/**
 * The Dockerfile runtime stage's ENV, each with its reason (CLK-168). No app setting lives in the image: HOURGLASS_CSP
 * there would flip testing and production together and the release gate's `-e` overrides it, so no test of the gate
 * could see it. The CSP mode comes from the per-APP_ENV table in src/lib/csp.ts instead.
 */
export const IMAGE_RUNTIME_ENV = {
  NODE_ENV: "production",
  NEXT_TELEMETRY_DISABLED: "1",
  PORT: "3000",
  HOSTNAME: "0.0.0.0",
} as const;
