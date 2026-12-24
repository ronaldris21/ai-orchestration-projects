import type { Browser, Page } from "@playwright/test";
import { expect, SIGNED_OUT, test } from "./fixtures/account";
import { signUp, submitted, uniqueEmail } from "./helpers";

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
    await submitted(max, () => max.getByRole("button", { name: "Accept invite" }).click());
    await expect(max).toHaveURL(/\/tracker$/);
    await expect(max.getByTestId("workspace-name")).toHaveText("Olga Agency");

    // As a member in Olga's workspace: sees the team, but no management controls.
    await max.goto("/team");
    await expect(max.getByTestId("member-row")).toHaveCount(2);
    await expect(max.getByLabel("Add new member")).toHaveCount(0);
    await expect(max.getByRole("button", { name: /Remove/ })).toHaveCount(0);

    // The switcher lists both workspaces and switches back to his own.
    await max.getByTestId("workspace-switcher").locator("summary").click();
    await submitted(max, () => max.getByRole("menuitem", { name: "Max Solo" }).click());
    await expect(max.getByTestId("workspace-name")).toHaveText("Max Solo");

    // Olga promotes Max to admin, then removes him.
    await page.reload();
    const maxRow = page.getByTestId("member-row").filter({ hasText: "Max Member" });
    await maxRow.getByLabel("Role for Max Member").selectOption("admin");
    await submitted(page, () => page.getByRole("dialog", { name: "Make Max Member an admin?" }).getByRole("button", { name: "Change role" }).click());
    // The select is controlled by the saved role: it shows Admin only once the server says so.
    await expect(maxRow.getByLabel("Role for Max Member")).toHaveValue("admin");
    await maxRow.getByRole("button", { name: "Remove Max Member" }).click();
    await submitted(page, () => page.getByRole("dialog", { name: "Remove Max Member?" }).getByRole("button", { name: "Remove member" }).click());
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
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByTestId("settings-workspace-name")).toHaveText("After Name");
    await expect(page.getByTestId("topbar")).toContainText("After Name");
  });
});

test("CLK-43: after a role change the role control shows the saved role, with and without a reload", async ({ page, addMember }) => {
  // Sam never logs in here, so he joins without a sign-up.
  await addMember("Sam Member");
  await page.goto("/team");
  const row = page.getByTestId("member-row").filter({ hasText: "Sam Member" });
  const select = row.getByLabel("Role for Sam Member");
  const confirm = page.getByRole("dialog").getByRole("button", { name: "Change role" });
  await expect(select).toHaveValue("member");

  // Cancelling changes nothing.
  await select.selectOption("admin");
  await page.getByRole("dialog", { name: "Make Sam Member an admin?" }).getByRole("button", { name: "Cancel" }).click();
  await expect(select).toHaveValue("member");

  // Twice in a row with no reload, then once more after a reload.
  for (const value of ["admin", "member", "admin", "member"] as const) {
    await select.selectOption(value);
    await confirm.click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(select).toHaveValue(value);
  }
  await select.selectOption("admin");
  await confirm.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(select).toHaveValue("admin");
  await page.reload();
  await expect(select).toHaveValue("admin");
});

/** The owner (on `owner`) invites a new person as an admin; they sign up, accept in their own browser and open the Team page. */
async function joinAsAdmin(browser: Browser, owner: Page, name: string) {
  const email = uniqueEmail("adm");
  await owner.goto("/team");
  await owner.getByLabel("Add new member").fill(email);
  await owner.getByLabel("Role", { exact: true }).selectOption("admin");
  await owner.getByRole("button", { name: "Invite" }).click();
  const link = (await owner.getByTestId("invite-link").textContent())?.trim() ?? "";
  const context = await browser.newContext(SIGNED_OUT);
  const page = await context.newPage();
  await signUp(page, { name, email, workspace: `${name} Solo` });
  await page.goto(link);
  await page.getByRole("button", { name: "Accept invite" }).click();
  await expect(page).toHaveURL(/\/tracker$/);
  await page.goto("/team");
  return { page, context };
}

const RULE_NOTE = "Only the owner can change or remove admins.";

test("CLK-190: an admin has no controls on a peer admin, keeps them on members, and the owner keeps all of them", async ({ page, browser, addMember }) => {
  await addMember("Peer Admin", "admin");
  await addMember("Plain Member");
  const { page: admin, context } = await joinAsAdmin(browser, page, "Ada Admin");

  const peer = admin.getByTestId("member-row").filter({ hasText: "Peer Admin" });
  const member = admin.getByTestId("member-row").filter({ hasText: "Plain Member" });
  await expect(admin.getByText(RULE_NOTE)).toBeVisible();
  await expect(peer).toBeVisible();
  await expect(peer.getByLabel("Role for Peer Admin")).toHaveCount(0);
  await expect(peer.getByRole("button", { name: /Remove/ })).toHaveCount(0);
  await expect(member.getByLabel("Role for Plain Member")).toBeVisible();
  await expect(member.getByRole("button", { name: "Remove Plain Member" })).toBeVisible();

  await page.goto("/team");
  await expect(page.getByText(RULE_NOTE)).toHaveCount(0);
  const ownerPeer = page.getByTestId("member-row").filter({ hasText: "Peer Admin" });
  await expect(ownerPeer.getByLabel("Role for Peer Admin")).toBeVisible();
  await expect(ownerPeer.getByRole("button", { name: "Remove Peer Admin" })).toBeVisible();
  await context.close();
});

test("CLK-190: an admin can step down to member and, promoted again, leave the workspace", async ({ page, browser }) => {
  const { page: admin, context } = await joinAsAdmin(browser, page, "Stella Step");
  const row = admin.getByTestId("member-row").filter({ hasText: "Stella Step" });
  await row.getByRole("button", { name: "Step down to member" }).click();
  await admin.getByRole("dialog", { name: "Step down to member?" }).getByRole("button", { name: "Step down" }).click();
  await expect(row.getByTestId("role-badge")).toHaveText("Member");
  await expect(admin.getByLabel("Add new member")).toHaveCount(0);

  await page.reload();
  const ownerRow = page.getByTestId("member-row").filter({ hasText: "Stella Step" });
  await ownerRow.getByLabel("Role for Stella Step").selectOption("admin");
  await page.getByRole("dialog").getByRole("button", { name: "Change role" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(ownerRow.getByLabel("Role for Stella Step")).toHaveValue("admin");

  await admin.reload();
  await admin.getByRole("button", { name: "Leave workspace" }).click();
  await admin.getByRole("dialog", { name: /^Leave / }).getByRole("button", { name: "Leave workspace" }).click();
  await expect(admin).toHaveURL(/\/tracker$/);
  await expect(admin.getByTestId("workspace-name")).toHaveText("Stella Step Solo");

  await page.reload();
  await expect(page.getByTestId("member-row").filter({ hasText: "Stella Step" })).toHaveCount(0);
  await context.close();
});
