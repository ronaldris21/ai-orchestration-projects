import { expect, test } from "./fixtures/account";

test("saving a new name and time zone confirms, persists after a reload and shows in the account menu", async ({ page, account }) => {
  await page.goto("/profile");
  await expect(page.getByRole("heading", { level: 1, name: "Profile" })).toBeVisible();
  await expect(page.getByLabel("Email")).toHaveValue(account.email);
  await expect(page.getByLabel("Email")).toBeDisabled();

  await page.getByLabel("Name", { exact: true }).fill("  Ada Lovelace ");
  await page.getByLabel("Time zone").selectOption("Asia/Tokyo");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Profile saved.");

  await page.reload();
  await expect(page.getByLabel("Name", { exact: true })).toHaveValue("Ada Lovelace");
  await expect(page.getByLabel("Time zone")).toHaveValue("Asia/Tokyo");

  await page.getByRole("button", { name: "Account menu" }).or(page.getByLabel("Account menu")).first().click();
  await expect(page.getByRole("menu")).toContainText("Ada Lovelace");
});

test("a blank name is rejected with an error and nothing is saved", async ({ page, db, account }) => {
  await page.goto("/profile");
  await page.getByLabel("Name", { exact: true }).fill("   ");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByTestId("form-error")).toHaveText("Enter your name (up to 80 characters).");
  await expect(page.getByRole("status")).toHaveCount(0);

  const [row] = await db<{ name: string }[]>`select name from "user" where id = ${account.userId}`;
  expect(row?.name).toBe(account.name);
});

test("a crafted /profile?password=changed link shows no password confirmation", async ({ page }) => {
  await page.goto("/profile?password=changed");
  await expect(page.getByRole("heading", { level: 1, name: "Profile" })).toBeVisible();
  await expect(page.getByText("Password changed.")).toHaveCount(0);
});
