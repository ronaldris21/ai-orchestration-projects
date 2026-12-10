import type { Browser, Page } from "@playwright/test";
import { SIGNED_OUT } from "./fixtures/account";
import { expect, test } from "./fixtures/csp";
import { PASSWORD_CHANGED_COOKIE as FLASH_COOKIE, PASSWORD_CHANGED_MESSAGE as CHANGED_MESSAGE } from "../../src/lib/password-changed";
import { logIn, PASSWORD, signUp, uniqueEmail } from "./helpers";

const NEW_PASSWORD = "brand-new-passphrase-77";

// Own users in own contexts: the shared `account` fixture would be revoked and sign out the worker's storageState.
async function twoDevices(browser: Browser) {
  const email = uniqueEmail("sessions");
  const a = await browser.newContext(SIGNED_OUT);
  const b = await browser.newContext(SIGNED_OUT);
  const pageA = await a.newPage();
  const pageB = await b.newPage();
  await signUp(pageA, { email });
  await pageB.goto("/login");
  await logIn(pageB, email);
  await expect(pageB).toHaveURL(/\/tracker$/);
  return { email, pageA, pageB, contextA: a, close: () => Promise.all([a.close(), b.close()]) };
}

async function changePassword(page: Page, current: string, next: string) {
  await page.goto("/profile");
  await page.getByLabel("Current password").fill(current);
  await page.getByLabel("New password", { exact: true }).fill(next);
  await page.getByLabel("Confirm new password").fill(next);
  await page.getByRole("button", { name: "Change password" }).click();
}

async function expectSignedOut(page: Page) {
  await page.goto("/tracker");
  await expect(page).toHaveURL(/\/login/);
}

test("changing the password signs out the other device and keeps this one", async ({ browser }) => {
  const { email, pageA, pageB, contextA, close } = await twoDevices(browser);
  await changePassword(pageA, PASSWORD, NEW_PASSWORD);
  await expect(pageA.getByRole("status")).toHaveText(CHANGED_MESSAGE);
  await expect(pageA.getByText(CHANGED_MESSAGE)).toHaveCount(1);
  await expect(pageA).toHaveURL(/\/profile$/);
  await expect.poll(async () => (await contextA.cookies()).some((c) => c.name === FLASH_COOKIE)).toBe(false);
  await expect(pageA.getByText(CHANGED_MESSAGE)).toHaveCount(1);
  await pageA.reload();
  await expect(pageA.getByRole("heading", { level: 1, name: "Profile" })).toBeVisible();
  await expect(pageA.getByText(CHANGED_MESSAGE)).toHaveCount(0);
  await pageA.goto("/profile?password=changed");
  await expect(pageA.getByRole("heading", { level: 1, name: "Profile" })).toBeVisible();
  await expect(pageA.getByText(CHANGED_MESSAGE)).toHaveCount(0);

  await expectSignedOut(pageB);
  await pageA.reload();
  await expect(pageA.getByRole("heading", { level: 1, name: "Profile" })).toBeVisible();

  await pageB.goto("/login");
  await logIn(pageB, email, PASSWORD);
  await expect(pageB.getByTestId("form-error")).toHaveText("Invalid email or password.");
  await logIn(pageB, email, NEW_PASSWORD);
  await expect(pageB).toHaveURL(/\/tracker$/);
  await close();
});

test("Log out other devices ends the other session and keeps this one", async ({ browser }) => {
  const { pageA, pageB, close } = await twoDevices(browser);
  await pageA.goto("/profile");
  await pageA.getByRole("button", { name: "Log out other devices" }).click();
  await expect(pageA.getByRole("status")).toHaveText("Signed out of every other device.");

  await expectSignedOut(pageB);
  await pageA.goto("/tracker");
  await expect(pageA).toHaveURL(/\/tracker$/);
  await close();
});

test("a wrong current password is refused and the other device stays signed in", async ({ browser }) => {
  const { pageA, pageB, close } = await twoDevices(browser);
  await changePassword(pageA, "not-the-password-1", NEW_PASSWORD);
  await expect(pageA.getByTestId("form-error")).toHaveText("Your current password is incorrect.");

  await pageB.goto("/tracker");
  await expect(pageB).toHaveURL(/\/tracker$/);
  await close();
});
