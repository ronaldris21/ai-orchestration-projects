import type { Browser, Locator, Page } from "@playwright/test";
import { expect, SIGNED_OUT, test } from "./fixtures/account";
import { signUp, submitted, uniqueEmail } from "./helpers";

/** Opens a person's role menu and picks a role, up to the question that asks before it changes. */
async function pickRole(row: Locator, name: string, role: "Admin" | "Member") {
  await row.getByLabel(`Role for ${name}`).click();
  await row.page().getByRole("menuitemradio", { name: role }).click();
}

/** Answers that question. */
const confirmRole = (page: Page, button: "Make admin" | "Make member") => page.getByRole("dialog").getByRole("button", { name: button }).click();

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
    // On a phone, revoking waits behind the row's menu, as removing a member does.
    const wide = page.viewportSize()!;
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(page.getByRole("button", { name: `Revoke the invite for ${memberEmail}` })).toHaveCount(0);
    await page.getByRole("button", { name: `More actions for ${memberEmail}` }).click();
    await expect(page.getByRole("menuitem", { name: "Revoke invite" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.setViewportSize(wide);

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
    await pickRole(maxRow, "Max Member", "Admin");
    await submitted(page, () => confirmRole(page, "Make admin"));
    // The badge, not the row: the row can hold the text "Admin" elsewhere.
    await expect(maxRow.getByTestId("role-badge")).toHaveText("Admin");
    // On a phone the removal waits behind the row's menu, away from the role control.
    const desktop = page.viewportSize()!;
    await page.setViewportSize({ width: 375, height: 812 });
    await expect(maxRow.getByRole("button", { name: "Remove Max Member" })).toHaveCount(0);
    await maxRow.getByRole("button", { name: "More actions for Max Member" }).click();
    await expect(page.getByRole("menuitem", { name: "Remove from workspace" })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.setViewportSize(desktop);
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

test("CLK-43: after a role change the role control and the badge agree, with and without a reload", async ({ page, addMember }) => {
  // Sam never logs in here, so he joins without a sign-up.
  await addMember("Sam Member");
  await page.goto("/team");
  const row = page.getByTestId("member-row").filter({ hasText: "Sam Member" });
  const control = row.getByLabel("Role for Sam Member");
  const badge = row.getByTestId("role-badge");
  await expect(badge).toHaveText("Member");
  await expect(control).toHaveAccessibleName("Role for Sam Member: Member");

  // Twice in a row with no reload, then once more after a reload.
  for (const label of ["Admin", "Member", "Admin", "Member"] as const) {
    await pickRole(row, "Sam Member", label);
    await confirmRole(page, label === "Admin" ? "Make admin" : "Make member");
    await expect(badge).toHaveText(label);
    await expect(control).toHaveAccessibleName(`Role for Sam Member: ${label}`);
  }
  await pickRole(row, "Sam Member", "Admin");
  await confirmRole(page, "Make admin");
  await expect(badge).toHaveText("Admin");
  await page.reload();
  await expect(badge).toHaveText("Admin");
  await expect(control).toHaveAccessibleName("Role for Sam Member: Admin");
});

/** Invites someone from this person's Team page and returns the link. */
async function invitePerson(page: Page, email: string) {
  await page.getByLabel("Add new member").fill(email);
  await submitted(page, () => page.getByRole("button", { name: "Invite" }).click());
  await expect(page.getByTestId("invite-row").filter({ hasText: email })).toBeVisible();
  return (await page.getByTestId("invite-link").textContent())?.trim() ?? "";
}

/** The owner (on `owner`) invites a new person as an admin; they sign up, accept in their own browser and open the Team page. */
async function joinAsAdmin(browser: Browser, owner: Page, name: string) {
  const email = uniqueEmail("adm");
  await owner.goto("/team");
  await owner.getByLabel("Role", { exact: true }).selectOption("admin");
  const link = await invitePerson(owner, email);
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
  await pickRole(row, "Stella Step", "Member");
  await admin.getByRole("dialog", { name: "Step down to member?" }).getByRole("button", { name: "Step down" }).click();
  await expect(row.getByTestId("role-badge")).toHaveText("Member");
  await expect(admin.getByLabel("Add new member")).toHaveCount(0);

  await page.reload();
  const ownerRow = page.getByTestId("member-row").filter({ hasText: "Stella Step" });
  await pickRole(ownerRow, "Stella Step", "Admin");
  await confirmRole(page, "Make admin");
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

test("CLK-357: a removed admin's invites are marked not valid, and a kept one works with the link already sent", async ({ page, browser }) => {
  const { page: admin, context } = await joinAsAdmin(browser, page, "Ira Inviter");
  const [first, second] = [uniqueEmail("kept"), uniqueEmail("left")];
  const link = await invitePerson(admin, first);
  await invitePerson(admin, second);

  // Stepping down and leaving say what stops working. Both are cancelled here.
  const own = admin.getByTestId("member-row").filter({ hasText: "Ira Inviter" });
  const mine = "2 pending invites you sent stop working until an owner or admin keeps them.";
  for (const [control, title] of [["Step down to member", "Step down to member?"], ["Leave workspace", /^Leave /]] as const) {
    await own.getByRole("button", { name: control }).click();
    const dialog = admin.getByRole("dialog", { name: title });
    await expect(dialog).toContainText(mine);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
  }

  await page.goto("/team");
  const rows = page.getByTestId("invite-row");
  const kept = rows.filter({ hasText: first });
  await expect(rows).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Keep invite" })).toHaveCount(0);
  await expect(page.getByText("Not valid.")).toHaveCount(0);

  await page.getByRole("button", { name: "Remove Ira Inviter" }).click();
  const remove = page.getByRole("dialog", { name: "Remove Ira Inviter?" });
  await expect(remove).toContainText("2 pending invites they sent stop working until an owner or admin keeps them.");
  await submitted(page, () => remove.getByRole("button", { name: "Remove member" }).click());
  const mark = "Not valid. Sent by Ira Inviter, who can no longer invite people.";
  await expect(kept).toContainText(mark);
  await expect(rows.filter({ hasText: second })).toContainText(mark);

  const inviteeContext = await browser.newContext(SIGNED_OUT);
  const invitee = await inviteeContext.newPage();
  await invitee.goto(link);
  await expect(invitee.getByRole("heading", { name: "Invite not available" })).toBeVisible();
  await expect(invitee.getByText("Ask your workspace admin for a new one.")).toBeVisible();

  await submitted(page, () => kept.getByRole("button", { name: "Keep invite" }).click());
  await expect(kept).not.toContainText("Not valid.");
  await expect(kept.getByRole("button", { name: "Keep invite" })).toHaveCount(0);
  await expect(rows.filter({ hasText: second })).toContainText(mark);

  await signUp(invitee, { name: "Nia Newcomer", email: first, workspace: "Nia Solo" });
  await invitee.goto(link);
  await invitee.getByRole("button", { name: "Accept invite" }).click();
  await expect(invitee).toHaveURL(/\/tracker$/);
  await page.reload();
  await expect(page.getByTestId("member-row").filter({ hasText: "Nia Newcomer" })).toBeVisible();
  await expect(rows).toHaveCount(1);

  await inviteeContext.close();
  await context.close();
});
