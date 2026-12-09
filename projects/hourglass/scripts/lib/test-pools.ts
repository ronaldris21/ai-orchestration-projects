// Pool size for vitest integration workers (CLK-127). Imported by vitest.config.ts, so it imports no other file.
// Production keeps the app default (10, src/db/client.ts): nothing here is read there.
// Each worker's getDb pool is capped at 3: a test awaits its queries in turn, so a file rarely holds more than a few.
// The e2e/preview server is left at the default: a cap of 4 left its peak at 10-11 own connections and added 15% wall time.
export const TEST_POOL_MAX = { integration: 3 } as const;
