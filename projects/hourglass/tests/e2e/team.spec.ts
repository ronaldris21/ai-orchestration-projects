import type { Browser, Locator, Page } from "@playwright/test";
import { expect, SIGNED_OUT, test } from "./fixtures/account";
import { signUp, submitted, uniqueEmail } from "./helpers";

const roleMenu = (row: Locator, name: string) => row.getByRole("button", { name: `Role for ${name}` });

/** Opens a member's role menu and picks a role; the page then asks before it saves. */
async function chooseRole(page: Page, row: Locator, name: string, role: "Admin" | "Member") {
  await roleMenu(row, name).click();
  await page.getByRole("menuitemradio", { name: new RegExp(`^${role}`) }).click();
}

async function confirmRole(page: Page, name: string, role: "Admin" | "Member") {
  const question = page.getByRole("dialog", { name: `Make ${name} ${role === "Admin" ? "an admin" : "a member"}?` });
  await question.getByRole("button", { name: `Make ${role.toLowerCase()}` }).click();
  await expect(question).toBeHidden();
}

/** The menu agrees with what the row reads: the saved role is the one ticked. */
async function expectChecked(page: Page, row: Locator, name: string, role: "Admin" | "Member") {
  await roleMenu(row, name).click();
  await expect(page.getByRole("menuitemradio", { name: new RegExp(`^${role}`) })).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
}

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
    await chooseRole(page, maxRow, "Max Member", "Admin");
    await submitted(page, () => confirmRole(page, "Max Member", "Admin"));
    // The one role control reads the saved role: it changes only once the server has.
    await expect(maxRow.getByTestId("role-badge")).toHaveText("Admin");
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

test("CLK-43: after a role change the role select and the badge agree, with and without a reload", async ({ page, addMember }) => {
  // Sam never logs in here, so he joins without a sign-up.
  await addMember("Sam Member");
  await page.goto("/team");
  const row = page.getByTestId("member-row").filter({ hasText: "Sam Member" });
  const badge = row.getByTestId("role-badge");
  await expect(badge).toHaveText("Member");
  await expectChecked(page, row, "Sam Member", "Member");

  // Twice in a row with no reload, then once more after a reload.
  for (const label of ["Admin", "Member", "Admin", "Member"] as const) {
    await chooseRole(page, row, "Sam Member", label);
    await confirmRole(page, "Sam Member", label);
    await expect(badge).toHaveText(label);
    await expectChecked(page, row, "Sam Member", label);
  }
  await chooseRole(page, row, "Sam Member", "Admin");
  await confirmRole(page, "Sam Member", "Admin");
  await expect(badge).toHaveText("Admin");
  await page.reload();
  await expect(badge).toHaveText("Admin");
  await expectChecked(page, row, "Sam Member", "Admin");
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
  await chooseRole(page, ownerRow, "Stella Step", "Admin");
  await confirmRole(page, "Stella Step", "Admin");
  await expect(ownerRow.getByTestId("role-badge")).toHaveText("Admin");

  await admin.reload();
  await admin.getByRole("button", { name: "Leave workspace" }).click();
  await admin.getByRole("dialog", { name: /^Leave / }).getByRole("button", { name: "Leave workspace" }).click();
  await expect(admin).toHaveURL(/\/tracker$/);
  await expect(admin.getByTestId("workspace-name")).toHaveText("Stella Step Solo");

  await page.reload();
  await expect(page.getByTestId("member-row").filter({ hasText: "Stella Step" })).toHaveCount(0);
  await context.close();
});
