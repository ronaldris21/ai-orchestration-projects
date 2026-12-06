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

test("CLK-43: after a role change the role select and the badge agree, with and without a reload", async ({ page, browser }) => {
  await signUp(page, { name: "Rhea Owner", workspace: "Rhea Studio" });
  await page.goto("/team");
  const memberEmail = uniqueEmail("sam");
  await page.getByLabel("Add new member").fill(memberEmail);
  await page.getByRole("button", { name: "Invite" }).click();
  const link = (await page.getByTestId("invite-link").textContent())?.trim() ?? "";

  const samContext = await browser.newContext();
  const sam = await samContext.newPage();
  await signUp(sam, { name: "Sam Member", email: memberEmail, workspace: "Sam Solo" });
  await sam.goto(link);
  await sam.getByRole("button", { name: "Accept invite" }).click();
  await expect(sam).toHaveURL(/\/tracker$/);
  await samContext.close();

  await page.reload();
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
