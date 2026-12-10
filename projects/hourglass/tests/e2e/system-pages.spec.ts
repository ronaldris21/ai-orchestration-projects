import type { Page } from "@playwright/test";
import postgres from "postgres";
import { expect as accountExpect, test as accountTest } from "./fixtures/account";
import { expect, test } from "./fixtures/csp";
import { signUp } from "./helpers";
import { createMigratedThrowawayDb, type ThrowawayDb } from "../../scripts/lib/db";
import { CI_E2E_SERVER } from "../../scripts/lib/e2e-server";
import { type RunningServer, startStandalone } from "../../scripts/lib/server";

// CLK-207: the pages a visitor lands on when something goes wrong keep the brand, the theme and a way out.

const THEMES = ["light", "dark"] as const;
const bg = (page: Page) => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
const fontSize = (page: Page, level: 1) => page.getByRole("heading", { level }).evaluate((el) => getComputedStyle(el).fontSize);

accountTest.describe("root not-found", () => {
  for (const colorScheme of THEMES) {
    accountTest(`a stale link while logged in: logo, 24px h1, the sentence and the way back, status 404 (${colorScheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme });
      const response = await page.goto("/this-page-does-not-exist");
      expect(response?.status()).toBe(404);
      await accountExpect(page).toHaveTitle("Page not found · Hourglass");
      await accountExpect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
      expect(await fontSize(page, 1)).toBe("24px");
      await accountExpect(page.getByText("The link may be broken, or the page may have moved.")).toBeVisible();
      await accountExpect(page.getByRole("main").getByText("Hourglass", { exact: true })).toBeVisible();
      await accountExpect(page.getByTestId("sidebar")).toHaveCount(0);
      await accountExpect(page.locator("html")).toHaveClass(colorScheme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/);
      expect(await bg(page)).toBe(colorScheme === "dark" ? await tokenBackground(page, true) : await tokenBackground(page, false));
      expect(await page.locator("body").innerText()).not.toMatch(/\b404\b/);

      await page.getByRole("link", { name: "Go to Time tracker" }).click();
      await accountExpect(page).toHaveURL(/\/tracker$/);
    });
  }

  accountTest("a nested unknown path is the same page", async ({ page }) => {
    const response = await page.goto("/reports/summary/nope/never");
    expect(response?.status()).toBe(404);
    await accountExpect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
  });
});

/** The page background the theme's tokens give, read from a throwaway element so the test never hard-codes a color. */
async function tokenBackground(page: Page, dark: boolean) {
  return page.evaluate((isDark) => {
    const probe = document.createElement("div");
    probe.className = isDark ? "dark" : "";
    probe.innerHTML = '<div class="bg-background"></div>';
    document.body.append(probe);
    const color = getComputedStyle(probe.firstElementChild!).backgroundColor;
    probe.remove();
    return color;
  }, dark);
}

test.describe("errors", () => {
  test.describe.configure({ mode: "serial" });

  let db: ThrowawayDb;
  let server: RunningServer;

  async function renameTable(from: string, to: string) {
    const sql = postgres(db.url, { max: 1, onnotice: () => {} });
    try {
      await sql.unsafe(`alter table "${from}" rename to "${to}"`);
    } finally {
      await sql.end();
    }
  }

  test.beforeAll(async () => {
    db = await createMigratedThrowawayDb("ci");
    server = await startStandalone({ databaseUrl: db.url, ...CI_E2E_SERVER, quiet: true });
  });

  test.afterAll(async () => {
    await server?.stop();
    await db?.drop();
  });

  test("a failing app page keeps the shell, shows the digest, and Try again spins and then recovers", async ({ browser }) => {
    test.setTimeout(120_000);
    const context = await browser.newContext({ baseURL: server.url, colorScheme: "light" });
    const page = await context.newPage();
    await signUp(page, { name: "Error Pages", workspace: "Error Pages WS" });

    await renameTable("time_entries", "time_entries_gone");
    await page.goto("/tracker");

    await expect(page.getByRole("heading", { level: 1, name: "Something went wrong" })).toBeVisible();
    expect(await fontSize(page, 1)).toBe("24px");
    await expect(page.getByTestId("sidebar")).toBeVisible();
    await expect(page.getByTestId("topbar")).toBeVisible();
    await expect(page.getByTestId("error-digest")).toHaveText(/^\d+$/);
    const [main, block] = await Promise.all([page.getByRole("main").boundingBox(), page.getByTestId("status-page").boundingBox()]);
    expect(block!.y - main!.y, "48px of space above the block").toBe(48);
    await expect(page.getByText("This page couldn't load. Try again, or pick another page from the menu.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Go to Time tracker" })).toHaveAttribute("href", "/tracker");
    await expect(page).toHaveTitle("Something went wrong · Hourglass");
    expect(await page.locator("body").innerText()).not.toMatch(/relation|time_entries|Failed query/i);

    // Other pages still work from the shell: the way out is the menu.
    await page.getByTestId("sidebar").getByRole("link", { name: "Calendar" }).click();
    await expect(page).toHaveURL(/\/calendar$/);
    await page.goBack();
    await expect(page.getByRole("heading", { level: 1, name: "Something went wrong" })).toBeVisible();

    // Try again while the refetch is held: spinner and aria-busy, and still broken afterwards (no loop).
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route(
      (url) => url.pathname === "/tracker",
      async (route) => {
        if (route.request().headers()["rsc"] !== "1") return route.continue();
        await gate;
        await route.continue().catch(() => {});
      },
    );
    const tryAgain = page.getByRole("button", { name: "Try again" });
    await tryAgain.click();
    await expect(tryAgain).toHaveAttribute("aria-busy", "true");
    await expect(tryAgain.locator("svg[data-slot='spinner']")).toBeVisible();
    release();
    await expect(tryAgain).not.toHaveAttribute("aria-busy", "true");
    await expect(page.getByRole("heading", { level: 1, name: "Something went wrong" })).toBeVisible();
    await page.unroute((url) => url.pathname === "/tracker");

    // Once the cause is gone, Try again brings the page back.
    await renameTable("time_entries_gone", "time_entries");
    await tryAgain.click();
    await expect(page.getByRole("heading", { level: 1, name: "Something went wrong" })).toBeHidden();
    await expect(page.getByTestId("sidebar")).toBeVisible();
    await expect(page).not.toHaveTitle(/Something went wrong/);
    await context.close();
  });

  for (const colorScheme of THEMES) {
    test(`global-error follows the OS (${colorScheme})`, async ({ browser }) => {
      const context = await browser.newContext({ baseURL: server.url, colorScheme });
      const page = await context.newPage();
      // The root layout's theme effect is the first caller of matchMedia after hydration; failing it there is a real
      // client error in the root layout, which only global-error can catch.
      await page.addInitScript(() => {
        const original = window.matchMedia.bind(window);
        let calls = 0;
        window.matchMedia = (query: string) => {
          calls += 1;
          if (calls === 2) throw new Error("forced root layout failure");
          return original(query);
        };
      });
      await page.goto("/login");
      await expect(page.getByRole("heading", { level: 1, name: "Something went wrong" })).toBeVisible();
      await expect(page.getByText("Hourglass couldn't load. Try again in a moment.")).toBeVisible();
      await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
      await expect(page.locator("html")).toHaveClass(colorScheme === "dark" ? /\bdark\b/ : /^(?!.*\bdark\b)/);
      expect(await bg(page)).toBe(await tokenBackground(page, colorScheme === "dark"));
      await context.close();
    });
  }
});
