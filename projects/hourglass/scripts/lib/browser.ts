import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { LaunchOptions } from "@playwright/test";

/**
 * Browser choice, without downloading anything:
 * 1. PW_EXECUTABLE_PATH, if set.
 * 2. Playwright's bundled headless shell, if `playwright install` has put one in the cache (the newest one there).
 * 3. The installed Google Chrome. This is the slowest option: its launches hung now and then when several builders
 *    ran e2e on this machine at once.
 */
export function browserLaunch(): { channel?: string; launchOptions?: LaunchOptions } {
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
