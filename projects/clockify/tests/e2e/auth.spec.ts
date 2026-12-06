import { expect, test } from "@playwright/test";
import { PASSWORD, logIn, logOut, signUp, uniqueEmail } from "./helpers";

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

  test("login errors don't reveal whether the email exists", async ({ page }) => {
    const { email } = await signUp(page);
    await logOut(page);

    const error = page.getByTestId("form-error");
    await logIn(page, email, "wrong-password-1");
    await expect(error).toHaveText("Invalid email or password.");
    await page.reload();
    await logIn(page, uniqueEmail("nobody"), PASSWORD);
    await expect(error).toHaveText("Invalid email or password.");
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

  test("the session cookie is httpOnly and SameSite=Lax", async ({ page, context }) => {
    await signUp(page);
    const cookie = (await context.cookies()).find((c) => c.name.endsWith("hourglass.session_token"));
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe("Lax");
  });
});

test("profile: name and time zone are saved", async ({ page }) => {
  await signUp(page, { name: "Old Name" });
  await page.goto("/profile");
  await page.getByLabel("Name").fill("New Name");
  await page.getByLabel("Time zone").selectOption("America/Chicago");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Profile saved.");
  await page.reload();
  await expect(page.getByLabel("Name")).toHaveValue("New Name");
  await expect(page.getByLabel("Time zone")).toHaveValue("America/Chicago");
});
