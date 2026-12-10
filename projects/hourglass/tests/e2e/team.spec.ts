import { expect, SIGNED_OUT, test } from "./fixtures/account";
import { signUp, uniqueEmail } from "./helpers";

test.describe("in Olga Agency", () => {
  test.use({ workspaceName: "Olga Agency" });
  test("owner invites a member by link; the member joins, switches workspaces and can't manage the team", async ({ page, browser }) => {
    await page.goto("/tracker");
    const memberEmail = uniqueEmail("max");

    await page.goto("/team");
    await page.getByLabel("Add new member").fill(memberEmail);
    await page.getByRole("button", { name: "Invite" }).click();
    const link = (await page.getByTestId("invite-link").textContent())?.trim() ?? "";
    expect(link).toMatch(/\/invite\/[\w-]+$/);
    await expect(page.getByTestId("invite-row")).toContainText(memberEmail);

    // Max already has his own workspace, then accepts Olga's invite.
    const maxContext = await browser.newContext(SIGNED_OUT);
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
    await maxRow.getByRole("button", { name: "Remove Max Member" }).click();
    await page.getByRole("dialog", { name: "Remove Max Member?" }).getByRole("button", { name: "Remove member" }).click();
    await expect(page.getByTestId("member-row")).toHaveCount(1);

    await maxContext.close();
  });
});

test.describe("in Before Name", () => {
  test.use({ workspaceName: "Before Name" });
  test("settings: the owner renames the workspace", async ({ page }) => {
    await page.goto("/settings");
    await expect(page.getByTestId("settings-workspace-name")).toHaveText("Before Name");
    await page.getByRole("button", { name: "Edit" }).click();
    await page.getByLabel("Workspace name").fill("After Name");
    await page.getByRole("button", { name: "Save" }).click();
    await expect(page.getByTestId("settings-workspace-name")).toHaveText("After Name");
    await expect(page.getByTestId("topbar")).toContainText("After Name");
  });
});

test("CLK-43: after a role change the role select and the badge agree, with and without a reload", async ({ page, addMember }) => {
  // Sam never logs in here, so he joins without a sign-up.
  await addMember("Sam Member");
  await page.goto("/team");
  const row = page.getByTestId("member-row").filter({ hasText: "Sam Member" });
  const select = row.getByLabel("Role for Sam Member");
  const badge = row.getByTestId("role-badge");
  await expect(badge).toHaveText("Member");
  await expect(select).toHaveValue("member");

  // Twice in a row with no reload, then once more after a reload.
  for (const [value, label] of [["admin", "Admin"], ["member", "Member"], ["admin", "Admin"], ["member", "Member"]] as const) {
    await select.selectOption(value);
    await row.getByRole("button", { name: "Save" }).click();
    await expect(badge).toHaveText(label);
    await expect(select).toHaveValue(value);
  }
  await row.getByLabel("Role for Sam Member").selectOption("admin");
  await row.getByRole("button", { name: "Save" }).click();
  await expect(badge).toHaveText("Admin");
  await page.reload();
  await expect(badge).toHaveText("Admin");
  await expect(select).toHaveValue("admin");
});
