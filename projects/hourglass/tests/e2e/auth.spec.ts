import { expect, type Page, test } from "@playwright/test";
import { SIGNED_OUT, test as signedIn } from "./fixtures/account";
import { PASSWORD, logIn, logOut, signUp, uniqueEmail } from "./helpers";

// Tests about signing up, logging out and lockout use their own accounts (or none). The rest borrow the worker's
// shared account (fixtures/account.ts) and must not log it out.

const DELAY = /^Too many failed attempts\. Try again in (\d+) seconds?\.$/;

/** Submits a wrong password, first waiting out any delay the previous failures earned, and leaves a clean form. */
async function failWithWrongPassword(page: Page, password: string, email = uniqueEmail("target")) {
  const error = page.getByTestId("form-error");
  for (;;) {
    await logIn(page, email, password);
    await expect(error).toBeVisible();
    const delay = DELAY.exec((await error.textContent()) ?? "");
    await page.reload();
    if (!delay) return;
    await page.waitForTimeout((Number(delay[1]) + 0.3) * 1000);
  }
}

test.describe("authentication", () => {
  test("sign up creates a workspace, then log out and log back in", async ({ page }) => {
    const { email, workspace } = await signUp(page, { name: "Ana Freelancer", workspace: "Ana Studio" });
    await expect(page.getByTestId("topbar")).toContainText(workspace);

    await page.goto("/team");
    const row = page.getByTestId("member-row");
    await expect(row).toHaveCount(1);
    await expect(row).toContainText("Ana Freelancer");
    await expect(row).toContainText("Owner");

    await logOut(page);

    // Signed out, app pages bounce to the login page and come back after logging in.
    await page.goto("/team");
    await expect(page).toHaveURL(/\/login\?next=%2Fteam$/);
    await logIn(page, email);
    await expect(page).toHaveURL(/\/team$/);
    await expect(page.getByTestId("topbar")).toContainText(workspace);
  });

  signedIn("login errors don't reveal whether the email exists", async ({ browser, account }) => {
    const signedOut = await browser.newContext(SIGNED_OUT);
    const page = await signedOut.newPage();
    await page.goto("/login");
    const email = account.email;

    const error = page.getByTestId("form-error");
    await logIn(page, email, "wrong-password-1");
    await expect(error).toHaveText("Invalid email or password.");
    await page.reload();
    await logIn(page, uniqueEmail("nobody"), PASSWORD);
    await expect(error).toHaveText("Invalid email or password.");
    await signedOut.close();
  });

  test("rotating X-Forwarded-For doesn't get around the failed-login delay", async ({ page, context }) => {
    test.setTimeout(90_000);
    const email = uniqueEmail("target");
    await page.goto("/login");
    const error = page.getByTestId("form-error");
    for (let i = 1; i <= 8; i++) {
      await context.setExtraHTTPHeaders({ "X-Forwarded-For": `198.51.100.${i}` });
      await failWithWrongPassword(page, `wrong-password-${i}`, email);
    }
    await context.setExtraHTTPHeaders({ "X-Forwarded-For": "198.51.100.99" });
    await logIn(page, email, "wrong-password-9");
    await expect(error).toHaveText(DELAY);
  });

  test("wrong passwords only slow an account down: the right password works after the delay", async ({ browser }) => {
    test.setTimeout(90_000);
    const owner = await browser.newContext(SIGNED_OUT);
    const { email } = await signUp(await owner.newPage());
    await owner.close();

    const context = await browser.newContext(SIGNED_OUT);
    const page = await context.newPage();
    await page.goto("/login");
    for (let i = 1; i <= 8; i++) await failWithWrongPassword(page, `wrong-password-${i}`, email);

    await logIn(page, email);
    const error = page.getByTestId("form-error");
    await expect(error).toHaveText(DELAY);
    const seconds = Number(DELAY.exec((await error.textContent()) ?? "")?.[1]);
    await page.reload();
    await page.waitForTimeout((seconds + 0.5) * 1000);
    await logIn(page, email);
    await expect(page).toHaveURL(/\/tracker$/);
    await context.close();
  });

  test("logging in again and again never blocks a user who has the right password", async ({ browser }) => {
    test.setTimeout(90_000);
    const owner = await browser.newContext(SIGNED_OUT);
    const { email } = await signUp(await owner.newPage());
    await owner.close();

    const context = await browser.newContext(SIGNED_OUT);
    const page = await context.newPage();
    for (let i = 0; i < 15; i++) {
      await context.clearCookies();
      await page.goto("/login");
      await logIn(page, email);
      await expect(page).toHaveURL(/\/tracker$/, { timeout: 15_000 });
    }
    await context.close();
  });

  signedIn("a crafted ?next= can't send a signed-in user to another site", async ({ page }) => {
    for (const next of ["/%09/evil.example/phish", "//evil.example", "/%5Cevil.example", "https://evil.example", "/.//evil.example", "/a/..//evil.example"]) {
      await page.goto(`/login?next=${next}`);
      await expect(page).toHaveURL(/\/tracker$/);
    }
  });

  test("every app route needs a session; health and auth pages don't", async ({ page, request }) => {
    for (const path of ["/", "/tracker", "/team", "/settings", "/profile"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/login(\?|$)/);
    }
    expect((await request.get("/api/health")).status()).toBe(200);
    await page.goto("/signup");
    await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  });

  signedIn("the session cookie is httpOnly and SameSite=Lax", async ({ page, context }) => {
    await page.goto("/tracker");
    const cookie = (await context.cookies()).find((c) => c.name.endsWith("hourglass.session_token"));
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe("Lax");
  });
});

signedIn("profile: name and time zone are saved", async ({ page }) => {
  await page.goto("/profile");
  await page.getByLabel("Name").fill("New Name");
  await page.getByLabel("Time zone").selectOption("America/Chicago");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Profile saved.");
  await page.reload();
  await expect(page.getByLabel("Name")).toHaveValue("New Name");
  await expect(page.getByLabel("Time zone")).toHaveValue("America/Chicago");
});
