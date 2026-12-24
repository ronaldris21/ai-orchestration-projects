import type { Page } from "@playwright/test";
import { expect as accountExpect, test as accountTest } from "./fixtures/account";
import { expect, test } from "./fixtures/csp";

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

for (const colorScheme of THEMES) {
  test(`global-error follows the OS (${colorScheme})`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, colorScheme });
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
