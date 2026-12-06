import { defineConfig } from "@playwright/test";
import { browserLaunch } from "./scripts/lib/browser";

// Visual baseline (CLK-81). Run through `pnpm test:visual` (scripts/e2e.ts); `pnpm test:visual:update` rewrites the
// baseline. One worker and one fixed viewport keep the pixels identical from run to run.
const baseURL = process.env.E2E_BASE_URL;
if (!baseURL) throw new Error("E2E_BASE_URL is not set: run the visual suite with `pnpm test:visual`");

export default defineConfig({
  testDir: "tests/e2e/visual",
  snapshotPathTemplate: "{testDir}/__screenshots__/{platform}/{arg}{ext}",
  fullyParallel: false,
  workers: 1,
  forbidOnly: true,
  retries: 0,
  reporter: [["list"]],
  expect: { toHaveScreenshot: { maxDiffPixels: 0, threshold: 0.1, animations: "disabled", caret: "hide" } },
  use: {
    baseURL,
    viewport: { width: 1440, height: 800 },
    deviceScaleFactor: 1,
    locale: "en-US",
    timezoneId: "UTC",
    reducedMotion: "reduce",
    ...browserLaunch(),
  },
  projects: [{ name: "visual" }],
});
