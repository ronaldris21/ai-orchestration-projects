// Pool sizes for processes that run against db-test (CLK-127). Imported by vitest.config.ts, so it imports no other file.
// Production keeps the app default (10, src/db/client.ts): nothing here is read there.
export const TEST_POOL_MAX = {
  /** Each vitest worker's getDb pool: a test awaits its queries in turn, so a file rarely holds more than a few. */
  integration: 3,
  /** The e2e/preview/visual standalone server: 3 Playwright workers drive it, each with a few requests in flight. */
  server: 4,
} as const;
