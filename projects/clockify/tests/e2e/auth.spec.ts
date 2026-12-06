import { expect, test } from "@playwright/test";
import { SIGNED_OUT, test as signedIn } from "./fixtures/account";
import { PASSWORD, logIn, logOut, signUp, uniqueEmail } from "./helpers";

// Tests about signing up, logging out and lockout use their own accounts (or none). The rest borrow the worker's
// shared account (fixtures/account.ts) and must not log it out.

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

  test("rotating X-Forwarded-For doesn't get around the login rate limit", async ({ page, context }) => {
    const email = uniqueEmail("target");
    await page.goto("/login");
    const error = page.getByTestId("form-error");
    for (let i = 1; i <= 10; i++) {
      await context.setExtraHTTPHeaders({ "X-Forwarded-For": `198.51.100.${i}` });
      await logIn(page, email, `wrong-password-${i}`);
      await expect(error).toHaveText("Invalid email or password.");
      await page.reload();
    }
    await context.setExtraHTTPHeaders({ "X-Forwarded-For": "198.51.100.99" });
    await logIn(page, email, "wrong-password-11");
    await expect(error).toHaveText(/^Too many login attempts\. Try again in \d+ minutes?\.$/);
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
