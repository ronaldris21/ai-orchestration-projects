import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type LaunchOptions, defineConfig, devices } from "@playwright/test";

// Post-deploy smoke suite (tests/smoke), run by `pipeline deploy --env <env>` and rollback against :3100 and :3200.
// It is read-only, so it is safe against production. SMOKE_BASE_URL / SMOKE_ENV / SMOKE_VERSION are set by the pipeline.
const baseURL = process.env.SMOKE_BASE_URL;
if (!baseURL) throw new Error("SMOKE_BASE_URL is not set: the deploy pipeline runs this suite");

/** Same browser choice as playwright.config.ts: PW_EXECUTABLE_PATH, then Playwright's cached headless shell, then Chrome. */
function browserLaunch(): { channel?: string; launchOptions?: LaunchOptions } {
  if (process.env.PW_EXECUTABLE_PATH) return { launchOptions: { executablePath: process.env.PW_EXECUTABLE_PATH } };
  const cache = process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), "Library", "Caches", "ms-playwright");
  if (existsSync(cache)) {
    const shells = readdirSync(cache)
      .filter((d) => d.startsWith("chromium_headless_shell-"))
      .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
    for (const dir of shells) {
      const bin = join(cache, dir, "chrome-headless-shell-mac-arm64", "chrome-headless-shell");
      if (existsSync(bin)) return { launchOptions: { executablePath: bin } };
    }
  }
  return { channel: "chrome" };
}

export default defineConfig({
  testDir: "tests/smoke",
  forbidOnly: true,
  retries: 1,
  workers: 1,
  reporter: [["line"]],
  outputDir: "test-results/smoke",
  use: { baseURL },
  projects: [{ name: "desktop", use: { ...devices["Desktop Chrome"], ...browserLaunch() } }],
});
