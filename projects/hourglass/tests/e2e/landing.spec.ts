import type { Locator, Page } from "@playwright/test";
import { expect, SIGNED_OUT, test } from "./fixtures/account";

// CLK-100: `/` is the public landing page. Signed-in people never see it: they go straight to the tracker.
const CLAIM = "Know where your time went";

const heading = (page: Page) => page.getByRole("heading", { level: 1 });
const shots = (page: Page) => page.locator("main figure img");

async function loaded(image: Locator) {
  await image.scrollIntoViewIfNeeded();
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
}

test("signed in, / answers a real 307 to the tracker and never shows the landing page", async ({ page }) => {
  const res = await page.request.get("/", { maxRedirects: 0 });
  expect(res.status()).toBe(307);
  expect(new URL(res.headers().location ?? "", "http://x").pathname).toBe("/tracker");
  await page.goto("/");
  await expect(page).toHaveURL(/\/tracker$/);
  await expect(heading(page)).toHaveText("Time tracker");
});

test.describe("signed out", () => {
  test.use(SIGNED_OUT);

  test("/ shows what the product does, its plan and the ways in, in the HTML itself", async ({ page, request }) => {
    const res = await request.get("/", { maxRedirects: 0 });
    expect(res.status()).toBe(200);
    expect(await res.text()).toContain(CLAIM);

    await page.goto("/");
    await expect(page).toHaveURL(/\/$/);
    await expect(heading(page)).toContainText(CLAIM);
    await expect(page).toHaveTitle("Hourglass: time tracking for freelancers and small teams");
    await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /^.{70,160}$/);
    await expect(page.locator('meta[name="robots"][content*="noindex"]')).toHaveCount(0);
    await expect(page.getByRole("region", { name: "What you get" })).toBeVisible();
    await expect(page.getByRole("region", { name: "Pricing" })).toContainText("Free");
    for (const landmark of ["banner", "main", "contentinfo"] as const) await expect(page.getByRole(landmark)).toHaveCount(1);
  });

  test("the main button opens sign-up and the header link opens log-in", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("main").getByRole("link", { name: "Create your account" }).first().click();
    await expect(page.getByRole("heading", { level: 1, name: "Create your account" })).toBeVisible();
    await page.goto("/");
    await page.getByRole("banner").getByRole("link", { name: "Log in" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Log in" })).toBeVisible();
    await expect(page).toHaveURL(/\/login$/);
  });

  test("the keyboard reaches the header links in reading order, then the main button", async ({ page }) => {
    await page.goto("/");
    for (const name of ["Hourglass", "Features", "Pricing", "Log in", "Sign up", "Create your account"]) {
      await page.keyboard.press("Tab");
      await expect(page.locator(":focus")).toHaveText(name);
    }
    await page.getByRole("banner").getByRole("link", { name: "Pricing" }).press("Enter");
    await expect(page.getByRole("region", { name: "Pricing" })).toBeInViewport();
  });

  test("only the first view's picture loads eagerly, at high priority (CLK-415)", async ({ page }) => {
    await page.goto("/");
    const how = await shots(page).evaluateAll((images: HTMLImageElement[]) => images.map((el) => `${el.loading} ${el.fetchPriority}`));
    // Each picture is two images, one per theme, and the first picture is the hero's.
    expect(how).toEqual(["eager high", "eager high", "lazy auto", "lazy auto", "lazy auto", "lazy auto"]);
  });

  test("the first view's picture is asked for before the page has its styles (CLK-415)", async ({ page }) => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route("**/*.css", async (route) => {
      await held;
      await route.continue();
    });
    // A lazy image waits for layout, and there is no layout while a stylesheet is on its way.
    const hero = page.waitForRequest((request) => /\/tracker-light\.[^/]*webp$/.test(request.url()));
    await page.goto("/", { waitUntil: "commit" });
    await hero;
    release();
    await page.unrouteAll({ behavior: "wait" });
  });

  for (const theme of ["light", "dark"] as const) {
    test.describe(theme, () => {
      test.use({ colorScheme: theme });

      test(`shows only the ${theme} pictures, each with a text alternative`, async ({ page }) => {
        await page.goto("/");
        const visible = shots(page).filter({ visible: true });
        await expect(visible).toHaveCount(3);
        await expect(shots(page)).toHaveCount(6);
        for (const image of await visible.all()) {
          await loaded(image);
          await expect(image).toHaveAttribute("alt", /.{20,}/);
          expect(await image.evaluate((el: HTMLImageElement) => el.currentSrc)).toContain(`-${theme}.`);
        }
      });
    });
  }

  for (const [width, size] of [[320, "-phone-"], [375, "-phone-"], [768, "-tablet-"]] as const) {
    test(`at ${width}px nothing scrolls sideways and the pictures are the ones taken for that width`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await page.goto("/");
      await expect(heading(page)).toBeVisible();
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      for (const name of ["Log in", "Sign up"]) await expect(page.getByRole("banner").getByRole("link", { name })).toBeInViewport({ ratio: 1 });
      const first = shots(page).filter({ visible: true }).first();
      await loaded(first);
      expect(await first.evaluate((el: HTMLImageElement) => el.currentSrc)).toContain(size);
    });
  }
});
