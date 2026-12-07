import { expect, SIGNED_OUT, test } from "./fixtures/account";

// Calendar is a placeholder today (CLK-26 replaces it and then updates this spec).
test("calendar: a signed-in user reaches the Calendar page from the sidebar, with its title and placeholder body", async ({ page }) => {
  await page.goto("/tracker");
  await page.getByRole("link", { name: "Calendar" }).click();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(page).toHaveTitle("Calendar · Hourglass");
  await expect(page.getByRole("heading", { level: 1, name: "Calendar" })).toBeVisible();
  await expect(page.getByText("Your time entries will appear here by day and week.")).toBeVisible();
  await expect(page.getByRole("link", { name: "Calendar" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("topbar")).toContainText("Hourglass");
});

test("calendar: signed out, /calendar goes to the login page and keeps the way back", async ({ browser }) => {
  const signedOut = await browser.newContext(SIGNED_OUT);
  const page = await signedOut.newPage();
  await page.goto("/calendar");
  await expect(page).toHaveURL(/\/login\?next=%2Fcalendar$/);
  await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Calendar" })).toHaveCount(0);
  await signedOut.close();
});
