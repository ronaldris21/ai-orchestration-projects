import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { ciWorkers } from "./scripts/lib/ci-slots-config.js";
import { TEST_POOL_MAX } from "./scripts/lib/test-pools.js";

const alias = {
  "@": fileURLToPath(new URL("./src", import.meta.url)),
  // Vitest is not a React Server Components bundler: resolve server-only the way Next does for server code.
  "server-only": fileURLToPath(new URL("./node_modules/server-only/empty.js", import.meta.url)),
};

export default defineConfig({
  resolve: { alias },
  test: {
    maxWorkers: ciWorkers(),
    projects: [
      {
        resolve: { alias },
        test: {
          name: "unit",
          environment: "node",
          include: ["src/**/*.test.ts", "scripts/**/*.test.ts", "tests/unit/**/*.test.ts"],
          testTimeout: 30_000,
        },
      },
      {
        resolve: { alias },
        test: {
          name: "integration",
          environment: "node",
          include: ["tests/integration/**/*.test.ts"],
          env: { DB_POOL_MAX: String(TEST_POOL_MAX.integration) },
          // Creates a throwaway database on the testing server, migrates it, and drops it afterwards.
          globalSetup: ["tests/integration/global-setup.ts"],
          testTimeout: 20_000,
          hookTimeout: 60_000,
        },
      },
    ],
  },
});
