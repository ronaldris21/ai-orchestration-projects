import { expect, SIGNED_OUT, test } from "./fixtures/account";

test.describe("signed in without a workspace", () => {
  test.beforeEach(async ({ db, account, workspace }) => {
    void workspace;
    await db`update session set active_workspace_id = null where user_id = ${account.userId}`;
    await db`delete from workspace_members where user_id = ${account.userId}`;
  });

  test("app pages send the user to /welcome, where creating a workspace lands on the tracker", async ({ page }) => {
    await page.goto("/tracker");
    await expect(page).toHaveURL(/\/welcome$/);
    await expect(page.getByRole("heading", { name: "Create a workspace" })).toBeVisible();

    await page.getByLabel("Workspace name").fill("Fresh Start");
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(page).toHaveURL(/\/tracker$/);
    await expect(page.getByTestId("workspace-name")).toHaveText("Fresh Start");

    await page.goto("/welcome");
    await expect(page).toHaveURL(/\/tracker$/);
  });

  test("a blank workspace name is rejected with an error and the user stays on /welcome", async ({ page }) => {
    await page.goto("/welcome");
    await page.getByLabel("Workspace name").fill("   ");
    await page.getByRole("button", { name: "Create workspace" }).click();
    await expect(page.getByTestId("form-error")).toHaveText("Name your workspace (up to 80 characters).");
    await expect(page).toHaveURL(/\/welcome$/);
  });
});

test("a signed-out visitor to /welcome is sent to the login page", async ({ browser }) => {
  const context = await browser.newContext(SIGNED_OUT);
  const page = await context.newPage();
  await page.goto("/welcome");
  await expect(page).toHaveURL(/\/login/);
  await context.close();
});
