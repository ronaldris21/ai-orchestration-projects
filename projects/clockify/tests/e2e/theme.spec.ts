import { expect, type Page } from "@playwright/test";
import { test } from "./fixtures/account";

const html = (page: Page) => page.locator("html");

async function pick(page: Page, name: "Light" | "Dark" | "System") {
  await page.getByRole("button", { name: "Theme" }).click();
  await page.getByRole("menuitemradio", { name }).click();
  await expect(page.getByRole("menu")).toBeHidden();
}

async function recordFirstPaint(page: Page) {
  await page.addInitScript(() => {
    document.addEventListener("DOMContentLoaded", () => {
      (window as unknown as { __atDcl: { dark: boolean; bg: string } }).__atDcl = {
        dark: document.documentElement.classList.contains("dark"),
        bg: getComputedStyle(document.body).backgroundColor,
      };
    });
  });
}

test.beforeEach(({}, info) => {
  test.skip(info.project.name !== "desktop", "theme behaviour does not depend on the viewport");
});

test.describe("OS preference dark", () => {
  test.use({ colorScheme: "dark" });

  test("a fresh browser follows the OS and marks System", async ({ page }) => {
    await page.goto("/tracker");
    await expect(html(page)).toHaveClass(/\bdark\b/);
    await page.getByRole("button", { name: "Theme" }).click();
    await expect(page.getByRole("menuitemradio", { name: "System" })).toHaveAttribute("aria-checked", "true");
  });

  test("picking Light wins over the OS, survives a reload, and the menu marks it", async ({ page }) => {
    await page.goto("/tracker");
    await pick(page, "Light");
    await expect(html(page)).not.toHaveClass(/\bdark\b/);
    await page.reload();
    await expect(html(page)).not.toHaveClass(/\bdark\b/);
    expect(await page.evaluate(() => localStorage.getItem("hourglass-theme"))).toBe("light");
    await page.getByRole("button", { name: "Theme" }).click();
    await expect(page.getByRole("menuitemradio", { name: "Light" })).toHaveAttribute("aria-checked", "true");
  });

  test("an unknown stored value is treated as System", async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem("hourglass-theme", "banana"));
    await page.goto("/tracker");
    await expect(html(page)).toHaveClass(/\bdark\b/);
  });
});

test.describe("OS preference light", () => {
  test.use({ colorScheme: "light" });

  test("a fresh browser is light, and Dark persists across reloads with no light frame", async ({ page }) => {
    await page.goto("/tracker");
    await expect(html(page)).not.toHaveClass(/\bdark\b/);
    await pick(page, "Dark");
    await expect(html(page)).toHaveClass(/\bdark\b/);

    await recordFirstPaint(page);
    await page.reload();
    const atDcl = await page.evaluate(() => (window as unknown as { __atDcl: { dark: boolean; bg: string } }).__atDcl);
    expect(atDcl.dark).toBe(true);
    expect(atDcl.bg).not.toBe("rgb(255, 255, 255)");
    await expect(html(page)).toHaveClass(/\bdark\b/);
  });

  test("the stored choice also applies outside the app shell (login and sign-up have no toggle)", async ({ page }) => {
    await page.goto("/tracker");
    await pick(page, "Dark");
    await page.goto("/no-such-page");
    await expect(html(page)).toHaveClass(/\bdark\b/);
  });

  test("System follows an OS change live, without a reload", async ({ page }) => {
    await page.goto("/tracker");
    await expect(html(page)).not.toHaveClass(/\bdark\b/);
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(html(page)).toHaveClass(/\bdark\b/);
    await page.emulateMedia({ colorScheme: "light" });
    await expect(html(page)).not.toHaveClass(/\bdark\b/);
  });

  test("an explicit choice ignores OS changes", async ({ page }) => {
    await page.goto("/tracker");
    await pick(page, "Light");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect(html(page)).not.toHaveClass(/\bdark\b/);
  });

  test("switching back to System follows the OS again", async ({ page }) => {
    await page.goto("/tracker");
    await pick(page, "Dark");
    await pick(page, "System");
    await expect(html(page)).not.toHaveClass(/\bdark\b/);
    expect(await page.evaluate(() => localStorage.getItem("hourglass-theme"))).toBe("system");
  });

  test("the choice is per browser: a second context starts from System", async ({ page, browser }) => {
    await page.goto("/tracker");
    await pick(page, "Dark");
    const other = await browser.newContext({ baseURL: test.info().project.use.baseURL, colorScheme: "light" });
    const second = await other.newPage();
    await second.goto("/tracker");
    await expect(html(second)).not.toHaveClass(/\bdark\b/);
    await other.close();
  });

  test("loads without hydration warnings in either theme", async ({ page }) => {
    const problems: string[] = [];
    page.on("console", (m) => {
      if (/hydrat|did not match|suppressHydrationWarning/i.test(m.text())) problems.push(m.text());
    });
    page.on("pageerror", (e) => problems.push(e.message));
    await page.goto("/tracker");
    await pick(page, "Dark");
    await page.reload();
    await page.getByRole("button", { name: "Theme" }).click();
    expect(problems).toEqual([]);
  });
});
