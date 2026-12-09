import { defineConfig, devices } from "@playwright/test";
import { browserLaunch } from "./scripts/lib/browser";
import { NOT_IN_RELEASE_GATE, onReleaseGate } from "./tests/e2e/release-gate";

// Run through `pnpm test:e2e` (scripts/e2e.ts), which starts the production build with a throwaway database and
// sets E2E_BASE_URL, or by the deploy's regression (E2E_TARGET=release, scripts/lib/deploy/regression.ts).
const baseURL = process.env.E2E_BASE_URL;
if (!baseURL) throw new Error("E2E_BASE_URL is not set: run e2e tests with `pnpm test:e2e`");

const browser = browserLaunch();

export default defineConfig({
  testDir: "tests/e2e",
  globalSetup: "./tests/e2e/fixtures/e2e-target-setup.ts",
  testIgnore: onReleaseGate() ? [/visual\//, ...Object.keys(NOT_IN_RELEASE_GATE).map((f) => `**/${f}`)] : /visual\//,
  fullyParallel: true,
  workers: 3,
  forbidOnly: true,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL, trace: "retain-on-failure" },
  projects: [
    // Tests titled "desktop:" / "mobile:" run only in that project.
    { name: "desktop", use: { ...devices["Desktop Chrome"], ...browser }, grepInvert: /mobile:/ },
    { name: "mobile", use: { ...devices["Pixel 7"], ...browser }, testMatch: /shell\.spec\.ts/, grepInvert: /desktop:/ },
  ],
});
