import { expect, test } from "./fixtures/account";

// The shell is behind the session (CLK-3): every test starts signed in (shared account, fresh workspace).
// Tests titled "desktop:" / "mobile:" run only in that Playwright project (grepInvert in playwright.config.ts).
// One worker per project for this file, so the mobile project signs up a single account.
test.describe.configure({ mode: "default" });

test.beforeEach(async ({ page }) => {
  await page.goto("/tracker");
});

const SECTIONS = [
  ["Time tracker", "/tracker"],
  ["Timesheet", "/timesheet"],
  ["Calendar", "/calendar"],
  ["My week", "/dashboard"],
  ["Reports", "/reports/summary"],
  ["Projects", "/projects"],
  ["Clients", "/clients"],
  ["Tags", "/tags"],
  ["Team", "/team"],
  ["Settings", "/settings"],
] as const;

test("the root opens the time tracker inside the app shell", async ({ page }) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/tracker$/);
  await expect(page.getByRole("heading", { level: 1, name: "Time tracker" })).toBeVisible();
  await expect(page.getByTestId("topbar")).toContainText("Hourglass");
  await expect(page).toHaveTitle("Time tracker · Hourglass");
});

test("GET / answers a real 307 to /tracker, before any page streams", async ({ request }) => {
  const res = await request.get("/", { maxRedirects: 0 });
  expect(res.status()).toBe(307);
  expect(new URL(res.headers().location ?? "", "http://x").pathname).toBe("/tracker");
});

test("desktop: the sidebar navigates to every section", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "desktop layout");
  await page.goto("/tracker");
  const nav = page.getByTestId("sidebar").getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link")).toHaveCount(SECTIONS.length);
  for (const [label, href] of SECTIONS) {
    await nav.getByRole("link", { name: label }).click();
    await expect(page).toHaveURL(new RegExp(`${href}$`));
    await expect(page.getByRole("heading", { level: 1, name: label })).toBeVisible();
    await expect(nav.getByRole("link", { name: label })).toHaveAttribute("aria-current", "page");
  }
});

test("desktop: the sidebar collapses to icons and expands again", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "desktop layout");
  await page.goto("/tracker");
  const sidebar = page.getByTestId("sidebar");
  const wide = (await sidebar.boundingBox())?.width ?? 0;
  await page.getByRole("button", { name: "Collapse sidebar" }).click();
  await expect.poll(async () => (await sidebar.boundingBox())?.width ?? 0).toBeLessThan(wide);
  await page.getByRole("button", { name: "Expand sidebar" }).click();
  await expect.poll(async () => (await sidebar.boundingBox())?.width ?? 0).toBe(wide);
});

test("mobile: the sidebar is a drawer opened from the top bar", async ({ page }, info) => {
  test.skip(info.project.name !== "mobile", "mobile layout");
  await page.goto("/tracker");
  await expect(page.getByTestId("sidebar")).toBeHidden();
  await page.getByRole("button", { name: "Open menu" }).click();
  const drawer = page.getByRole("dialog");
  await expect(drawer).toBeVisible();
  await drawer.getByRole("link", { name: "Reports" }).click();
  await expect(page).toHaveURL(/\/reports\/summary$/);
  await expect(page.getByRole("heading", { level: 1, name: "Reports" })).toBeVisible();
  await expect(drawer).toBeHidden();
});
