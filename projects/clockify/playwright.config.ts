import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type LaunchOptions, defineConfig, devices } from "@playwright/test";

// Run through `pnpm test:e2e` (scripts/e2e.ts), which starts the production build with a throwaway database and
// sets E2E_BASE_URL.
const baseURL = process.env.E2E_BASE_URL;
if (!baseURL) throw new Error("E2E_BASE_URL is not set: run e2e tests with `pnpm test:e2e`");

/**
 * Browser choice, without downloading anything:
 * 1. PW_EXECUTABLE_PATH, if set.
 * 2. Playwright's bundled headless shell, if `playwright install` has put one in the cache (the newest one there).
 * 3. The installed Google Chrome. This is the slowest option: its launches hung now and then when several builders
 *    ran e2e on this machine at once.
 */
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
const browser = browserLaunch();

export default defineConfig({
  testDir: "tests/e2e",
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
