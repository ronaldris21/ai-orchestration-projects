import { defineConfig, devices } from "@playwright/test";

// Run through `pnpm test:e2e` (scripts/e2e.ts), which starts the production build with a throwaway database and
// sets E2E_BASE_URL. Uses the locally installed Chrome; set PW_CHANNEL="" to use Playwright's bundled Chromium.
const baseURL = process.env.E2E_BASE_URL;
if (!baseURL) throw new Error("E2E_BASE_URL is not set: run e2e tests with `pnpm test:e2e`");
const channel = process.env.PW_CHANNEL ?? "chrome";

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  // Real Chrome launches are heavy; several builders run e2e on this machine at once. Keep the worker count low.
  workers: 2,
  forbidOnly: true,
  retries: 0,
  reporter: [["list"]],
  use: {
    baseURL,
    trace: "retain-on-failure",
    ...(channel ? { channel } : {}),
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], ...(channel ? { channel } : {}) }, grepInvert: /mobile:/ },
    { name: "mobile", use: { ...devices["Pixel 7"], ...(channel ? { channel } : {}) }, testMatch: /shell\.spec\.ts/, grepInvert: /desktop:/ },
  ],
});
