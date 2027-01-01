import type { Browser, Page } from "@playwright/test";
import type postgres from "postgres";
import { expect, SIGNED_OUT, test } from "./fixtures/account";
import { PASSWORD_CHANGED_COOKIE as FLASH_COOKIE, PASSWORD_CHANGED_MESSAGE as CHANGED_MESSAGE } from "../../src/lib/password-changed";
import { logIn, PASSWORD, signInNewPerson } from "./helpers";

const NEW_PASSWORD = "brand-new-passphrase-77";

// Own users in own contexts: the shared `account` fixture would be revoked and sign out the worker's storageState.
async function twoDevices(browser: Browser, db: postgres.Sql) {
  const a = await browser.newContext(SIGNED_OUT);
  const b = await browser.newContext(SIGNED_OUT);
  const pageA = await a.newPage();
  const pageB = await b.newPage();
  const { email } = await signInNewPerson(pageA, db);
  await pageB.goto("/login");
  await logIn(pageB, email);
  await expect(pageB).toHaveURL(/\/tracker$/);
  return { email, pageA, pageB, contextA: a, close: () => Promise.all([a.close(), b.close()]) };
}

const passwordFields = (page: Page) => [page.getByLabel("Current password"), page.getByLabel("New password", { exact: true }), page.getByLabel("Confirm new password")];

/** Fills the password form on the page as it is and sends it: what the page already shows stays until the answer. */
async function sendPasswords(page: Page, current: string, next: string, confirmation = next) {
  const [currentField, newField, confirmField] = passwordFields(page);
  await currentField!.fill(current);
  await newField!.fill(next);
  await confirmField!.fill(confirmation);
  await page.getByRole("button", { name: "Change password" }).click();
}

async function changePassword(page: Page, current: string, next: string) {
  await page.goto("/profile");
  await sendPasswords(page, current, next);
}

async function expectSignedOut(page: Page) {
  await page.goto("/tracker");
  await expect(page).toHaveURL(/\/login/);
}

test("changing the password signs out the other device and keeps this one", async ({ browser, db }) => {
  const { email, pageA, pageB, contextA, close } = await twoDevices(browser, db);
  await changePassword(pageA, PASSWORD, NEW_PASSWORD);
  await expect(pageA.getByRole("status")).toHaveText(CHANGED_MESSAGE);
  await expect(pageA.getByText(CHANGED_MESSAGE)).toHaveCount(1);
  await expect(pageA).toHaveURL(/\/profile$/);
  await expect.poll(async () => (await contextA.cookies()).some((c) => c.name === FLASH_COOKIE)).toBe(false);
  await expect(pageA.getByText(CHANGED_MESSAGE)).toHaveCount(1);
  for (const field of passwordFields(pageA)) await expect(field).toHaveValue("");
  await expect(pageA.getByRole("button", { name: "Change password" })).toBeEnabled();
  await pageA.reload();
  await expect(pageA.getByRole("heading", { level: 1, name: "Profile" })).toBeVisible();
  await expect(pageA.getByText(CHANGED_MESSAGE)).toHaveCount(0);
  // CLK-195: the next screen this device opens is still signed in.
  await pageA.goto("/tracker");
  await expect(pageA).toHaveURL(/\/tracker$/);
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

test("Log out other devices ends the other session and keeps this one", async ({ browser, db }) => {
  const { pageA, pageB, close } = await twoDevices(browser, db);
  await pageA.goto("/profile");
  await pageA.getByRole("button", { name: "Log out other devices" }).click();
  await expect(pageA.getByRole("status")).toHaveText("Signed out of every other device.");

  await expectSignedOut(pageB);
  await pageA.goto("/tracker");
  await expect(pageA).toHaveURL(/\/tracker$/);
  await close();
});

test("a wrong current password is refused and the other device stays signed in", async ({ browser, db }) => {
  const { pageA, pageB, close } = await twoDevices(browser, db);
  await changePassword(pageA, "not-the-password-1", NEW_PASSWORD);
  await expect(pageA.getByTestId("form-error")).toHaveText("Your current password is incorrect.");

  await pageB.goto("/tracker");
  await expect(pageB).toHaveURL(/\/tracker$/);
  await close();
});

// CLK-195: an error must not stand beside what is being typed now, and dismissing one brings no older message back.
test("a refused password change says why until the person types again", async ({ browser, db }) => {
  const context = await browser.newContext(SIGNED_OUT);
  const page = await context.newPage();
  await signInNewPerson(page, db);
  const [current, next, confirm] = passwordFields(page);
  const error = page.getByTestId("form-error");
  const mismatch = "The new passwords don't match.";
  await page.goto("/profile");
  await page.waitForLoadState("networkidle"); // hydrated, so typing is heard

  await sendPasswords(page, PASSWORD, NEW_PASSWORD, "something-else-88");
  await expect(error).toHaveText(mismatch);
  await confirm!.fill("x");
  await expect(error).toHaveCount(0);

  // The same refusal shows again, and the other new-password field clears it too.
  await sendPasswords(page, PASSWORD, NEW_PASSWORD, "something-else-88");
  await expect(error).toHaveText(mismatch);
  await next!.fill("x");
  await expect(error).toHaveCount(0);

  await sendPasswords(page, "not-the-password-1", NEW_PASSWORD);
  await expect(error).toHaveText("Your current password is incorrect.");
  for (const field of passwordFields(page)) await expect(field).toHaveValue("");
  await current!.fill("x");
  await expect(error).toHaveCount(0);

  await sendPasswords(page, PASSWORD, NEW_PASSWORD);
  await expect(page.getByRole("status")).toHaveText(CHANGED_MESSAGE);

  await page.waitForLoadState("networkidle");
  await sendPasswords(page, "not-the-password-1", "another-passphrase-99");
  await expect(error).toHaveText("Your current password is incorrect.");
  await expect(page.getByText(CHANGED_MESSAGE)).toHaveCount(0);
  await current!.fill("x");
  await expect(error).toHaveCount(0);
  await expect(page.getByText(CHANGED_MESSAGE), "the earlier success does not come back").toHaveCount(0);
  await context.close();
});
