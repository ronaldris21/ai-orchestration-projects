import { expect, SIGNED_OUT, test } from "./fixtures/account";

// Reports is a placeholder today (CLK-15 replaces it and then updates this spec).
test("reports: a signed-in user reaches the Reports page from the sidebar, with its title and placeholder body", async ({ page }) => {
  await page.goto("/tracker");
  await page.getByRole("link", { name: "Reports" }).click();
  await expect(page).toHaveURL(/\/reports$/);
  await expect(page).toHaveTitle("Reports · Hourglass");
  await expect(page.getByRole("heading", { level: 1, name: "Reports" })).toBeVisible();
  await expect(page.getByText("Summary and detailed reports of your tracked time will appear here.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Reports" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("topbar")).toContainText("Hourglass");
});

test("reports: signed out, /reports goes to the login page and keeps the way back", async ({ browser }) => {
  const signedOut = await browser.newContext(SIGNED_OUT);
  const page = await signedOut.newPage();
  await page.goto("/reports");
  await expect(page).toHaveURL(/\/login\?next=%2Freports$/);
  await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Reports" })).toHaveCount(0);
  await signedOut.close();
});
