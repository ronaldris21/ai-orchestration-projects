// CLK-415: the run that takes the landing page's pictures again writes demo data, so it gets the e2e suite's database
// guard. The URL here only reaches a parser: the guard refuses before it connects.
import { resolve } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import config from "../landing-shots/playwright.config";
import { ACCEPTED_BY_TESTING_ONLY } from "./helpers/db-target-urls";

afterEach(() => vi.unstubAllEnvs());

it("the landing-shots config refuses a database that is not a throwaway one", async () => {
  expect(config.globalSetup).toBeTypeOf("string");
  // Playwright resolves the path from the config's folder.
  const setup = (await import(resolve(import.meta.dirname, "../landing-shots", String(config.globalSetup)))) as { default: () => Promise<void> };
  vi.stubEnv("E2E_BASE_URL", "http://127.0.0.1:3333");
  vi.stubEnv("E2E_DATABASE_URL", ACCEPTED_BY_TESTING_ONLY[0]);
  await expect(setup.default()).rejects.toThrow(/refusing to run the e2e suite: .*database/);
});
