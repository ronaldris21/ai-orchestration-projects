import { expect, test } from "./fixtures/account";

test("owner renames the workspace and the new name shows in the settings and the top bar after a reload", async ({ page, workspace }) => {
  await page.goto("/settings");
  await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
  await expect(page.getByTestId("settings-workspace-name")).toHaveText(workspace.name);

  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Workspace name").fill("  Renamed Studio ");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("settings-workspace-name")).toHaveText("Renamed Studio");
  await expect(page.getByTestId("workspace-name")).toHaveText("Renamed Studio");

  await page.reload();
  await expect(page.getByTestId("settings-workspace-name")).toHaveText("Renamed Studio");
  await expect(page.getByTestId("workspace-name")).toHaveText("Renamed Studio");
});

test("a blank workspace name is rejected with an error and the name stays as it was", async ({ page, workspace }) => {
  await page.goto("/settings");
  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Workspace name").fill("   ");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Workspace name must be 1–80 characters.")).toBeVisible();

  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("settings-workspace-name")).toHaveText(workspace.name);
  await page.reload();
  await expect(page.getByTestId("settings-workspace-name")).toHaveText(workspace.name);
});

test("a plain member sees the workspace name but has no way to edit it", async ({ page, db, workspace }) => {
  await db`update workspace_members set role = 'member' where workspace_id = ${workspace.id} and user_id = ${workspace.userId}`;
  await page.goto("/settings");
  await expect(page.getByTestId("settings-workspace-name")).toHaveText(workspace.name);
  await expect(page.getByText("Only owners and admins can change workspace settings.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Edit" })).toHaveCount(0);
});
