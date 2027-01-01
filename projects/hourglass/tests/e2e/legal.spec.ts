import type { Locator, Page } from "@playwright/test";
import { expect, SIGNED_OUT, test } from "./fixtures/account";

// CLK-451: the draft privacy and terms pages, open to everyone and linked from the landing page and sign-up.
const DRAFT = "Draft. A lawyer has not reviewed this text yet.";
const PAGES = [
  { path: "/privacy", title: "Privacy" },
  { path: "/terms", title: "Terms" },
];

async function opens(page: Page, path: string, title: string) {
  const res = await page.goto(path);
  expect(res?.status()).toBe(200);
  await expect(page).toHaveURL(new RegExp(`${path}$`));
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
  // The first words of the page, before its title.
  await expect(page.getByRole("main")).toHaveText(new RegExp(`^${DRAFT.replaceAll(".", "\\.")}`));
}

/** The focused element draws a ring: a box shadow or an outline. */
const ringed = (focused: Locator) => focused.evaluate((el) => getComputedStyle(el).boxShadow !== "none" || getComputedStyle(el).outlineStyle !== "none");

async function tabTo(page: Page, names: string[]) {
  for (const name of names) {
    await page.keyboard.press("Tab");
    await expect(page.locator(":focus")).toHaveText(name);
    expect(await ringed(page.locator(":focus"))).toBe(true);
  }
}

/** CLK-485: the first Tab lands on the header's logo, a link named Hourglass to `/` with a ring. */
async function tabToLogo(page: Page, path: string) {
  await page.goto(path);
  await page.keyboard.press("Tab");
  const logo = page.getByRole("banner").getByRole("link", { name: "Hourglass", exact: true });
  await expect(logo).toBeFocused();
  await expect(logo).toHaveAttribute("href", "/");
  expect(await ringed(logo)).toBe(true);
  return logo;
}

test("signed in, both pages open and say they are drafts", async ({ page }) => {
  for (const { path, title } of PAGES) await opens(page, path, title);
});

test("signed in, the header logo leads back to the tracker", async ({ page }) => {
  for (const { path } of PAGES) {
    await (await tabToLogo(page, path)).press("Enter");
    await expect(page).toHaveURL(/\/tracker$/);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Time tracker");
  }
});

test.describe("signed out", () => {
  test.use(SIGNED_OUT);

  test("both pages open, say they are drafts, show the year they changed and ask not to be indexed", async ({ page }) => {
    for (const { path, title } of PAGES) {
      await opens(page, path, title);
      await expect(page.getByText(/^Last updated .*\b20\d\d$/)).toBeVisible();
      await expect(page.locator('meta[name="robots"][content*="noindex"]')).toHaveCount(1);
      await expect(page.getByText("Run by: Not set yet")).toBeVisible();
    }
  });

  test("the header logo leads to the landing page", async ({ page }) => {
    for (const { path } of PAGES) {
      await (await tabToLogo(page, path)).click();
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByRole("heading", { level: 1 })).toContainText("Know where your time went");
    }
  });

  for (const colorScheme of ["light", "dark"] as const) {
    for (const width of [375, 1440]) {
      test(`the header logo is a named link with a ring at ${width}px (${colorScheme})`, async ({ page }) => {
        await page.emulateMedia({ colorScheme });
        await page.setViewportSize({ width, height: 800 });
        for (const { path } of PAGES) await tabToLogo(page, path);
      });
    }
  }

  test("the landing page's footer links to both", async ({ page }) => {
    for (const { title, path } of PAGES) {
      await page.goto("/");
      await page.getByRole("contentinfo").getByRole("link", { name: title }).click();
      await expect(page).toHaveURL(new RegExp(`${path}$`));
      await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
    }
  });

  test("from these pages the section links go back to the landing page's sections", async ({ page }) => {
    await page.goto("/privacy");
    await page.getByRole("contentinfo").getByRole("link", { name: "Pricing" }).click();
    await expect(page).toHaveURL(/\/#pricing$/);
    await expect(page.getByRole("region", { name: "Pricing" })).toBeInViewport();
  });

  test("sign-up links to both in a new tab, keeps the half-filled form and claims no agreement", async ({ page }) => {
    await page.goto("/signup");
    const main = page.locator("form");
    await expect(main).toContainText("How we handle your data: Privacy (draft) and Terms (draft).");
    await expect(main).not.toContainText(/agree|accept|consent/i);
    await page.getByLabel("Your name").fill("Half Filled");
    for (const { title, path } of PAGES) {
      const opened = page.context().waitForEvent("page");
      await page.getByRole("link", { name: `${title} (draft)` }).click();
      const tab = await opened;
      await expect(tab).toHaveURL(new RegExp(`${path}$`));
      await expect(tab.getByRole("heading", { level: 1, name: title })).toBeVisible();
      await tab.close();
    }
    await expect(page.getByLabel("Your name")).toHaveValue("Half Filled");
  });

  test("the keyboard reaches the sign-up links after the button, with a visible ring", async ({ page }) => {
    await page.goto("/signup");
    await page.getByRole("button", { name: "Create account" }).focus();
    await tabTo(page, ["Privacy (draft)", "Terms (draft)", "Log in"]);
  });

  test("the keyboard reaches the footer's legal links last and in order, with a visible ring", async ({ page }) => {
    await page.goto("/privacy");
    await page.getByRole("contentinfo").getByRole("link", { name: "Features" }).focus();
    await tabTo(page, ["Pricing", "Log in", "Sign up", "Privacy", "Terms"]);
  });

  test("only the two exact addresses are open", async ({ request }) => {
    for (const path of ["/privacy/x", "/termsx", "/terms/x", "/privacyx"]) {
      const res = await request.get(path, { maxRedirects: 0 });
      expect(res.status(), path).toBe(307);
      expect(new URL(res.headers().location ?? "", "http://x").pathname, path).toBe("/login");
    }
  });

  for (const width of [320, 360]) {
    test(`at ${width}px nothing scrolls sideways and each row reads as a list`, async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      for (const { path } of PAGES) {
        await page.goto(path);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(width);
      }
      await page.goto("/privacy");
      const cells = page.getByRole("table").first().locator("tbody tr").first().locator("td");
      const boxes = await Promise.all([0, 1, 2].map(async (i) => (await cells.nth(i).boundingBox())!));
      expect(boxes[1]!.y).toBeGreaterThanOrEqual(boxes[0]!.y + boxes[0]!.height);
      expect(boxes[2]!.y).toBeGreaterThanOrEqual(boxes[1]!.y + boxes[1]!.height);
      await expect(cells.nth(2)).toContainText("How long");
    });
  }

  test("on a wide screen a row's cells sit side by side under their column names", async ({ page }) => {
    await page.goto("/privacy");
    const table = page.getByRole("table").first();
    await expect(table.getByRole("columnheader")).toHaveText(["What", "Why", "How long"]);
    const cells = table.locator("tbody tr").first().locator("td");
    const [what, why] = await Promise.all([0, 1].map(async (i) => (await cells.nth(i).boundingBox())!));
    expect(why!.y).toBe(what!.y);
    expect(why!.x).toBeGreaterThan(what!.x);
  });
});
