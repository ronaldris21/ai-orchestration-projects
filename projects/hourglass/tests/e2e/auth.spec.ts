import { createHash } from "node:crypto";
import type { Page } from "@playwright/test";
import { SIGNED_OUT, test as signedIn } from "./fixtures/account";
import { expect, test } from "./fixtures/csp";
import { PASSWORD, logIn, logOut, signUp, uniqueEmail } from "./helpers";

// Tests about signing up, logging out and the failed-login delay use their own accounts (or none). The rest borrow the worker's
// shared account (fixtures/account.ts) and must not log it out.

const DELAY = /^Too many failed attempts\. Try again in (\d+) seconds?\.$/;

// A login is waited for by what it shows (the tracker, or the refusal), never by a clock. This is only the hang backstop
// for one login; a test that logs in n times gets n of them, so the budget grows with the work, not with a guess.
const LOGIN_BACKSTOP_MS = 60_000;

/** Submits a wrong password, retrying while the server still answers with the delay its earlier failures earned (a refused attempt writes nothing), and leaves a clean form. */
async function failWithWrongPassword(page: Page, password: string, email = uniqueEmail("target")) {
  const error = page.getByTestId("form-error");
  await expect(async () => {
    await page.reload();
    await logIn(page, email, password);
    await expect(error).toBeVisible();
    expect(await error.textContent()).not.toMatch(DELAY);
  }).toPass({ intervals: [500], timeout: LOGIN_BACKSTOP_MS });
  await expect(error).toHaveText("Invalid email or password.");
  await page.reload();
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
    test.setTimeout(10 * LOGIN_BACKSTOP_MS);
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

  test("the delay ends once the stranger stops: the right password works after it", async ({ browser }) => {
    test.setTimeout(12 * LOGIN_BACKSTOP_MS);
    const owner = await browser.newContext(SIGNED_OUT);
    const { email } = await signUp(await owner.newPage());
    await owner.close();

    const context = await browser.newContext(SIGNED_OUT);
    const page = await context.newPage();
    await page.goto("/login");
    for (let i = 1; i <= 8; i++) await failWithWrongPassword(page, `wrong-password-${i}`, email);

    await logIn(page, email);
    await expect(page.getByTestId("form-error")).toHaveText(DELAY);
    await expect(async () => {
      await page.reload();
      await logIn(page, email);
      await expect(page.getByTestId("form-error").or(page.getByTestId("topbar"))).toBeVisible({ timeout: LOGIN_BACKSTOP_MS });
      expect(page.url()).toMatch(/\/tracker$/);
    }).toPass({ intervals: [500], timeout: LOGIN_BACKSTOP_MS * 5 });
    await context.close();
  });

  test("logging in again and again never blocks a user who has the right password", async ({ browser }) => {
    test.setTimeout(17 * LOGIN_BACKSTOP_MS);
    const owner = await browser.newContext(SIGNED_OUT);
    const { email } = await signUp(await owner.newPage());
    await owner.close();

    const context = await browser.newContext(SIGNED_OUT);
    const page = await context.newPage();
    for (let i = 0; i < 15; i++) {
      await context.clearCookies();
      await page.goto("/login");
      await logIn(page, email);
      await expect(page).toHaveURL(/\/tracker$/, { timeout: LOGIN_BACKSTOP_MS });
    }
    await context.close();
  });

  signedIn("a stored ceiling block refuses even the right password, with the same text for an unregistered email", async ({ browser, db }) => {
    const owner = await browser.newContext(SIGNED_OUT);
    const { email } = await signUp(await owner.newPage());
    await owner.close();
    const stranger = uniqueEmail("never-registered");
    // Spelled out here on purpose: if the app's key formula drifts from this one, the test fails instead of passing.
    const accountKey = (e: string) => createHash("sha256").update(`acct\0${e}`).digest("base64url");
    for (const e of [email, stranger]) {
      await db`insert into login_attempts (key, attempts, window_ends_at, blocked_until)
        values (${accountKey(e)}, 100, now() + interval '24 hours', now() + interval '15 minutes')`;
    }

    const context = await browser.newContext(SIGNED_OUT);
    const page = await context.newPage();
    for (const e of [email, stranger]) {
      await page.goto("/login");
      await logIn(page, e);
      await expect(page.getByTestId("form-error")).toHaveText("Too many failed attempts. Try again in 15 minutes.");
      await expect(page).toHaveURL(/\/login$/);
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
    for (const path of ["/tracker", "/team", "/settings", "/profile"]) {
      await page.goto(path);
      await expect(page).toHaveURL(/\/login(\?|$)/);
    }
    expect((await request.get("/api/health")).status()).toBe(200);
    await page.goto("/signup");
    await expect(page.getByRole("heading", { name: "Create your account" })).toBeVisible();
  });

  test("signed out, / is the public landing page; a cookie that is no session gets the login page, not a loop", async ({ page, context, baseURL }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole("banner").getByRole("link", { name: "Log in" })).toBeVisible();
    await context.addCookies([{ name: "hourglass-e2e.session_token", value: "expired.signature", url: baseURL! }]);
    await page.goto("/");
    await expect(page).toHaveURL(/\/login$/);
  });

  signedIn("the session cookie is httpOnly and SameSite=Lax", async ({ page, context }) => {
    await page.goto("/tracker");
    const cookie = (await context.cookies()).find((c) => /^hourglass-e2e\.session_token$/.test(c.name));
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
