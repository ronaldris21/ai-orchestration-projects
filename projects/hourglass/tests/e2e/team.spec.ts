import type { Browser, Locator, Page } from "@playwright/test";
import type postgres from "postgres";
import { ACCOUNT_NAME, expect, SIGNED_OUT, test } from "./fixtures/account";
import { shownBox, signInNewPerson, submitted, uniqueEmail } from "./helpers";
import { closeInvite, createInvite, inviteButton, inviteDialog, invitePerson, tab } from "./team-steps";

/** Opens a person's role menu and picks a role, up to the question that asks before it changes. */
async function pickRole(row: Locator, name: string, role: "Admin" | "Member") {
  await row.getByLabel(`Role for ${name}`).click();
  await row.page().getByRole("menuitemradio", { name: role }).click();
}

/** Answers that question. */
const confirmRole = (page: Page, button: "Make admin" | "Make member") => page.getByRole("dialog").getByRole("button", { name: button }).click();

test.describe("in Olga Agency", () => {
  test.use({ workspaceName: "Olga Agency" });
  test("owner invites a member by link; the member joins, switches workspaces and can't manage the team", async ({ page, browser, db }) => {
    await page.goto("/tracker");
    const memberEmail = uniqueEmail("max");

    await page.goto("/team");
    const link = await invitePerson(page, memberEmail);
    expect(link).toMatch(/\/invite\/[\w-]+$/);
    await tab(page, "Pending invites").click();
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
    await signInNewPerson(max, db, { name: "Max Member", email: memberEmail, workspace: "Max Solo" });
    await max.goto(link);
    await expect(max.getByRole("heading", { name: "Join Olga Agency" })).toBeVisible();
    await submitted(max, () => max.getByRole("button", { name: "Accept invite" }).click());
    await expect(max).toHaveURL(/\/tracker$/);
    await expect(max.getByTestId("workspace-name")).toHaveText("Olga Agency");

    // One invite is left pending, so that the member's page has something it could leak.
    const pendingEmail = uniqueEmail("pending");
    await page.goto("/team");
    const pendingToken = (await invitePerson(page, pendingEmail)).split("/invite/")[1]!;

    // As a member in Olga's workspace: sees the team, but no management controls and nothing about that invite.
    for (const path of ["/team", "/team?tab=invites"]) {
      const sent = await (await max.goto(path))!.text();
      expect(sent).toContain(ACCOUNT_NAME);
      expect(sent).not.toContain(pendingEmail);
      expect(sent).not.toContain(pendingToken);
      expect(sent).not.toContain("Pending invites");
    }
    await max.goto("/team");
    await expect(max.getByTestId("member-row")).toHaveCount(2);
    await expect(inviteButton(max)).toHaveCount(0);
    await expect(max.getByRole("navigation", { name: "Team lists" })).toHaveCount(0);
    await expect(max.getByRole("button", { name: /Remove/ })).toHaveCount(0);
    // The invites' address gives a member the members.
    await max.goto("/team?tab=invites");
    await expect(max.getByTestId("member-row")).toHaveCount(2);
    await expect(max.getByRole("heading", { name: "Pending invites" })).toHaveCount(0);

    // The switcher lists both workspaces and switches back to his own.
    await max.getByTestId("workspace-switcher").locator("summary").click();
    await submitted(max, () => max.getByRole("menuitem", { name: "Max Solo" }).click());
    await expect(max.getByTestId("workspace-name")).toHaveText("Max Solo");

    // Olga promotes Max to admin, then removes him.
    await page.goto("/team");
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

/** The invited person logs in in their own browser and accepts the invite at `link`. */
async function joinByLink(browser: Browser, db: postgres.Sql, link: string, name: string, email: string) {
  const context = await browser.newContext(SIGNED_OUT);
  const page = await context.newPage();
  await signInNewPerson(page, db, { name, email, workspace: `${name} Solo` });
  await page.goto(link);
  await page.getByRole("button", { name: "Accept invite" }).click();
  await expect(page).toHaveURL(/\/tracker$/);
  return { page, context };
}

/** The owner (on `owner`) invites a new person as an admin; they log in, accept in their own browser and open the Team page. */
async function joinAsAdmin(browser: Browser, db: postgres.Sql, owner: Page, name: string) {
  const email = uniqueEmail("adm");
  await owner.goto("/team");
  const link = await invitePerson(owner, email, "admin");
  const joined = await joinByLink(browser, db, link, name, email);
  await joined.page.goto("/team");
  return joined;
}

const RULE_NOTE = "Only the owner can change or remove admins.";

test("CLK-190: an admin has no controls on a peer admin, keeps them on members, and the owner keeps all of them", async ({ page, browser, addMember, db }) => {
  await addMember("Peer Admin", "admin");
  await addMember("Plain Member");
  const { page: admin, context } = await joinAsAdmin(browser, db, page, "Ada Admin");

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

test("CLK-190: an admin can step down to member and, promoted again, leave the workspace", async ({ page, browser, db }) => {
  const { page: admin, context } = await joinAsAdmin(browser, db, page, "Stella Step");
  const row = admin.getByTestId("member-row").filter({ hasText: "Stella Step" });
  await pickRole(row, "Stella Step", "Member");
  await admin.getByRole("dialog", { name: "Step down to member?" }).getByRole("button", { name: "Step down" }).click();
  await expect(row.getByTestId("role-badge")).toHaveText("Member");
  await expect(inviteButton(admin)).toHaveCount(0);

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

test("CLK-357: a removed admin's invites are marked not valid, and a kept one works with the link already sent", async ({ page, browser, db }) => {
  const { page: admin, context } = await joinAsAdmin(browser, db, page, "Ira Inviter");
  const [first, second] = [uniqueEmail("kept"), uniqueEmail("left")];
  const link = await invitePerson(admin, first);
  await invitePerson(admin, second);

  // Stepping down and leaving say what stops working. Both are cancelled here.
  const own = admin.getByTestId("member-row").filter({ hasText: "Ira Inviter" });
  const mine = "2 pending invites you sent stop working until an owner or admin keeps them.";
  const questions: [() => Promise<void>, string | RegExp][] = [
    [() => pickRole(own, "Ira Inviter", "Member"), "Step down to member?"],
    [() => own.getByRole("button", { name: "Leave workspace" }).click(), /^Leave /],
  ];
  for (const [ask, title] of questions) {
    await ask();
    const dialog = admin.getByRole("dialog", { name: title });
    await expect(dialog).toContainText(mine);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
  }

  await page.goto("/team?tab=invites");
  const rows = page.getByTestId("invite-row");
  const kept = rows.filter({ hasText: first });
  await expect(rows).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Keep invite" })).toHaveCount(0);
  await expect(page.getByText("Not valid.")).toHaveCount(0);

  await tab(page, "Members").click();
  await page.getByRole("button", { name: "Remove Ira Inviter" }).click();
  const remove = page.getByRole("dialog", { name: "Remove Ira Inviter?" });
  await expect(remove).toContainText("2 pending invites they sent stop working until an owner or admin keeps them.");
  await submitted(page, () => remove.getByRole("button", { name: "Remove member" }).click());
  await tab(page, "Pending invites").click();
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
  await expect(kept.getByRole("button", { name: "Copy link" })).toBeFocused();
  await expect(rows.filter({ hasText: second })).toContainText(mark);

  await signInNewPerson(invitee, db, { name: "Nia Newcomer", email: first, workspace: "Nia Solo" });
  await invitee.goto(link);
  await invitee.getByRole("button", { name: "Accept invite" }).click();
  await expect(invitee).toHaveURL(/\/tracker$/);
  await page.reload();
  await expect(rows).toHaveCount(1);
  await tab(page, "Members").click();
  await expect(page.getByTestId("member-row").filter({ hasText: "Nia Newcomer" })).toBeVisible();

  await inviteeContext.close();
  await context.close();
});

test("the tabs carry the counts and keep the address, and each list has its own search and empty state", async ({ page, addMember }) => {
  await addMember("Sam Member");
  await addMember("Ivy Idle");
  await page.goto("/team");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Team · 3");
  await expect(tab(page, "Members")).toHaveText("Members 3");
  await expect(tab(page, "Members")).toHaveAttribute("aria-current", "page");
  await expect(tab(page, "Pending invites")).toHaveText("Pending invites 0");

  await tab(page, "Pending invites").click();
  await expect(page).toHaveURL(/\/team\?tab=invites$/);
  await expect(tab(page, "Pending invites")).toHaveAttribute("aria-current", "page");
  await expect(page.getByText("No pending invites", { exact: true })).toBeVisible();
  await expect(page.getByTestId("member-row")).toHaveCount(0);

  const [wanted, other] = [uniqueEmail("wanted"), uniqueEmail("other")];
  await invitePerson(page, wanted);
  await invitePerson(page, other);
  await expect(tab(page, "Pending invites")).toHaveText("Pending invites 2");
  await page.getByRole("searchbox", { name: "Search invites" }).fill(wanted);
  await expect(page.getByTestId("invite-row")).toHaveCount(1);
  await expect(page.getByText("1 of 2 invites")).toBeVisible();

  await tab(page, "Members").click();
  const search = page.getByRole("searchbox", { name: "Search members" });
  await expect(search).toHaveValue("");
  await expect(page.getByTestId("member-row")).toHaveCount(3);
  await search.fill("zzz");
  await expect(page.getByText('No members match "zzz"')).toBeVisible();
  // The box has its own clear button; the empty list offers another.
  await page.getByRole("region", { name: "Members" }).getByRole("button", { name: "Clear search" }).click();
  await expect(page.getByTestId("member-row")).toHaveCount(3);
  await expect(search).toBeFocused();

  // The address holds the tab: a reload and Back show it again, and a value it does not know is the members.
  await page.goto("/team?tab=invites");
  await page.reload();
  await expect(tab(page, "Pending invites")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("invite-row")).toHaveCount(2);
  await tab(page, "Members").click();
  await expect(page.getByTestId("member-row")).toHaveCount(3);
  await page.goBack();
  await expect(page).toHaveURL(/\/team\?tab=invites$/);
  await expect(page.getByTestId("invite-row")).toHaveCount(2);
  await page.goto("/team?tab=nope");
  await expect(tab(page, "Members")).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("member-row")).toHaveCount(3);
  await expect(page.getByTestId("invite-row")).toHaveCount(0);
});

test("B01: after an admin is invited, the next invite starts as Member", async ({ page }) => {
  await page.goto("/team");
  await createInvite(page, uniqueEmail("boss"), "admin");
  const dialog = inviteDialog(page);
  await dialog.getByRole("button", { name: "Invite another" }).click();
  await expect(dialog.getByLabel("Role", { exact: true })).toHaveValue("member");
  await expect(dialog.getByLabel("Add new member")).toHaveValue("");

  await closeInvite(page);
  await expect(inviteButton(page)).toBeFocused();
  await expect(tab(page, "Pending invites")).toHaveText("Pending invites 1");
});

test("B10: a revoked invite leaves no link behind", async ({ page }) => {
  const email = uniqueEmail("gone");
  await page.goto("/team");
  await invitePerson(page, email);
  // By the tab, not by address: whatever the page kept of the invite is still there to show.
  await tab(page, "Pending invites").click();
  await page.getByRole("button", { name: `Revoke the invite for ${email}` }).click();
  await submitted(page, () => page.getByRole("dialog").getByRole("button", { name: "Revoke invite" }).click());
  await expect(page.getByTestId("invite-row")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Pending invites" })).toBeFocused();
  await expect(page.getByTestId("invite-link")).toHaveCount(0);
  await inviteButton(page).click();
  await expect(inviteDialog(page).getByLabel("Add new member")).toHaveValue("");
  await expect(page.getByTestId("invite-link")).toHaveCount(0);
});

test("B09: a revoke the server refuses says so, and the invite stays", async ({ page, db, workspace }) => {
  const email = uniqueEmail("kept");
  await page.goto("/team");
  await invitePerson(page, email);
  await tab(page, "Pending invites").click();
  await expect(page.getByTestId("invite-row")).toHaveCount(1);
  // The role is taken away behind the open page, as another owner or admin would.
  await db`update workspace_members set role = 'member' where workspace_id = ${workspace.id} and user_id = ${workspace.userId}`;

  await page.getByRole("button", { name: `Revoke the invite for ${email}` }).click();
  const dialog = page.getByRole("dialog");
  await submitted(page, () => dialog.getByRole("button", { name: "Revoke invite" }).click());
  await expect(dialog.getByRole("alert")).toHaveText("Only owners and admins can revoke invites.");
  await expect(page.getByTestId("entry-toast")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByTestId("invite-row")).toContainText(email);
  expect(await db`select 1 from workspace_invites where workspace_id = ${workspace.id}`).toHaveLength(1);
});

test("CLK-417: a revoke after the invite was accepted says that the person has joined, and the lists follow", async ({ page, browser, db }) => {
  const email = uniqueEmail("late");
  await page.goto("/team");
  const link = await invitePerson(page, email);
  await tab(page, "Pending invites").click();
  await expect(page.getByTestId("invite-row")).toContainText(email);
  await expect(tab(page, "Members")).toHaveText("Members 1");

  // The person joins while this page stays open.
  await (await joinByLink(browser, db, link, "Lena Late", email)).context.close();

  await page.getByRole("button", { name: `Revoke the invite for ${email}` }).click();
  const dialog = page.getByRole("dialog");
  await submitted(page, () => dialog.getByRole("button", { name: "Revoke invite" }).click());
  await expect(dialog.getByRole("alert")).toHaveText(`${email} has already joined this workspace, so there is no invite to revoke. To take away their access, remove them under Members.`);
  await expect(page.getByTestId("invite-row")).toHaveCount(0);
  await expect(page.getByTestId("entry-toast")).toHaveCount(0);

  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("heading", { name: "Pending invites" })).toBeFocused();
  await expect(tab(page, "Pending invites")).toHaveText("Pending invites 0");
  await expect(tab(page, "Members")).toHaveText("Members 2");
  await tab(page, "Members").click();
  await expect(page.getByTestId("member-row").filter({ hasText: "Lena Late" })).toBeVisible();
});

test("B12: after stepping down, focus is on the Members heading", async ({ page, db, workspace }) => {
  await db`update workspace_members set role = 'admin' where workspace_id = ${workspace.id} and user_id = ${workspace.userId}`;
  await page.goto("/team");
  const own = page.getByTestId("member-row").filter({ hasText: ACCOUNT_NAME });
  await pickRole(own, ACCOUNT_NAME, "Member");
  await submitted(page, () => page.getByRole("dialog", { name: "Step down to member?" }).getByRole("button", { name: "Step down" }).click());
  await expect(own.getByTestId("role-badge")).toHaveText("Member");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Members", exact: true })).toBeFocused();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 812 }, permissions: ["clipboard-read", "clipboard-write"] });

  test("the title and count show, inviting is a sheet on the bottom edge, and Copied covers no button", async ({ page }) => {
    await page.goto("/team");
    const title = page.getByRole("heading", { level: 1 });
    await expect(title).toHaveText("Team · 1");
    // A title for screen readers only is a box one pixel wide.
    expect((await shownBox(title)).width).toBeGreaterThan(40);

    await createInvite(page, uniqueEmail("phone"));
    const dialog = inviteDialog(page);
    await expect
      .poll(async () => {
        const box = await shownBox(dialog);
        return [box.x, box.width, box.y + box.height].map(Math.round);
      })
      .toEqual([0, 375, 812]);

    const link = (await dialog.getByTestId("invite-link").innerText()).trim();
    await dialog.getByRole("button", { name: "Copy link" }).click();
    await expect(dialog.getByRole("button", { name: "Copied" })).toBeVisible();
    await expect(dialog.getByRole("status").filter({ hasText: "Link copied" })).toHaveCount(1);
    await expect(page.getByTestId("entry-toast")).toHaveCount(0);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);
  });
});
