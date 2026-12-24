import { fileURLToPath } from "node:url";
import { configDefaults, defineConfig } from "vitest/config";
import { ciWorkers } from "./scripts/lib/ci-slots-config.js";
import { DEPLOY_TEST_FILES } from "./scripts/lib/deploy-test-paths.js";
import { TEST_POOL_MAX } from "./scripts/lib/test-pools.js";

const alias = {
  "@": fileURLToPath(new URL("./src", import.meta.url)),
  // Vitest is not a React Server Components bundler: resolve server-only the way Next does for server code.
  "server-only": fileURLToPath(new URL("./node_modules/server-only/empty.js", import.meta.url)),
};

const integrationProject = (name: string, files: { include: string[]; exclude?: string[] }) => ({
  resolve: { alias },
  test: {
    name,
    environment: "node" as const,
    ...files,
    env: { DB_POOL_MAX: String(TEST_POOL_MAX.integration) },
    // Creates a throwaway database on the testing server, migrates it, and drops it afterwards.
    globalSetup: ["tests/integration/global-setup.ts"],
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});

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
      integrationProject("integration", { include: ["tests/integration/**/*.test.ts"], exclude: [...configDefaults.exclude, ...DEPLOY_TEST_FILES] }),
      // CLK-246: `pnpm pipeline ci` runs this one only when a deploy path changed; every deploy and the nightly run it.
      integrationProject("integration-deploy", { include: [...DEPLOY_TEST_FILES] }),
    ],
  },
});
