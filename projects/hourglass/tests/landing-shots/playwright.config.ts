import { defineConfig } from "@playwright/test";
import { browserLaunch } from "../../scripts/lib/browser";

// Takes the landing page's product pictures again, from the real app with demo data (CLK-100, docs/design/landing.md):
//   pnpm build && pnpm exec tsx scripts/e2e.ts --config tests/landing-shots/playwright.config.ts
// scripts/e2e.ts gives it the production build and a throwaway database. Not a test: no pipeline stage runs it.
// It writes demo data, so it refuses any other database, with the e2e suite's own guard.
export default defineConfig({
  testDir: ".",
  globalSetup: "../e2e/fixtures/e2e-target-setup.ts",
  outputDir: "../../test-results/landing-shots",
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  use: { baseURL: process.env.E2E_BASE_URL, deviceScaleFactor: 2, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce", ...browserLaunch() },
});
