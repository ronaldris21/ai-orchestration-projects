import { defineConfig, devices } from "@playwright/test";

// Post-deploy smoke suite (tests/smoke), run by `pnpm pipeline deploy|rollback` against :3100 and :3200.
// It is read-only, so it is safe against production. SMOKE_BASE_URL / SMOKE_ENV / SMOKE_VERSION are set by the pipeline.
const baseURL = process.env.SMOKE_BASE_URL;
if (!baseURL) throw new Error("SMOKE_BASE_URL is not set: the deploy pipeline runs this suite");
const channel = process.env.PW_CHANNEL ?? "chrome";

export default defineConfig({
  testDir: "tests/smoke",
  forbidOnly: true,
  retries: 1,
  workers: 1,
  reporter: [["line"]],
  outputDir: "test-results/smoke",
  use: { baseURL, ...(channel ? { channel } : {}) },
  projects: [{ name: "desktop", use: { ...devices["Desktop Chrome"], ...(channel ? { channel } : {}) } }],
});
