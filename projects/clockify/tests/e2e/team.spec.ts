import { expect, test } from "@playwright/test";
import { signUp, uniqueEmail } from "./helpers";

test("owner invites a member by link; the member joins, switches workspaces and can't manage the team", async ({ page, browser }) => {
  await signUp(page, { name: "Olga Owner", workspace: "Olga Agency" });
  const memberEmail = uniqueEmail("max");

  await page.goto("/team");
  await page.getByLabel("Add new member").fill(memberEmail);
  await page.getByRole("button", { name: "Invite" }).click();
  const link = (await page.getByTestId("invite-link").textContent())?.trim() ?? "";
  expect(link).toMatch(/\/invite\/[\w-]+$/);
  await expect(page.getByTestId("invite-row")).toContainText(memberEmail);

  // Max already has his own workspace, then accepts Olga's invite.
  const maxContext = await browser.newContext();
  const max = await maxContext.newPage();
  await signUp(max, { name: "Max Member", email: memberEmail, workspace: "Max Solo" });
  await max.goto(link);
  await expect(max.getByRole("heading", { name: "Join Olga Agency" })).toBeVisible();
  await max.getByRole("button", { name: "Accept invite" }).click();
  await expect(max).toHaveURL(/\/tracker$/);
  await expect(max.getByTestId("workspace-name")).toHaveText("Olga Agency");

  // As a member in Olga's workspace: sees the team, but no management controls.
  await max.goto("/team");
  await expect(max.getByTestId("member-row")).toHaveCount(2);
  await expect(max.getByLabel("Add new member")).toHaveCount(0);
  await expect(max.getByRole("button", { name: /Remove/ })).toHaveCount(0);

  // The switcher lists both workspaces and switches back to his own.
  await max.getByTestId("workspace-switcher").locator("summary").click();
  await max.getByRole("menuitem", { name: "Max Solo" }).click();
  await expect(max.getByTestId("workspace-name")).toHaveText("Max Solo");

  // Olga promotes Max to admin, then removes him.
  await page.reload();
  const maxRow = page.getByTestId("member-row").filter({ hasText: "Max Member" });
  await maxRow.getByLabel("Role for Max Member").selectOption("admin");
  await maxRow.getByRole("button", { name: "Save" }).click();
  await expect(maxRow).toContainText("Admin");
  page.once("dialog", (d) => d.accept());
  await maxRow.getByRole("button", { name: "Remove Max Member" }).click();
  await expect(page.getByTestId("member-row")).toHaveCount(1);

  await maxContext.close();
});

test("settings: the owner renames the workspace", async ({ page }) => {
  await signUp(page, { workspace: "Before Name" });
  await page.goto("/settings");
  await expect(page.getByTestId("settings-workspace-name")).toHaveText("Before Name");
  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Workspace name").fill("After Name");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("settings-workspace-name")).toHaveText("After Name");
  await expect(page.getByTestId("topbar")).toContainText("After Name");
});
