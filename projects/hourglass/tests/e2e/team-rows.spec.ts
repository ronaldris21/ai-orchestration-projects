// CLK-385: the Team rows on a phone, long invite addresses, and where focus goes after acting on an invite.
import type { Locator, Page } from "@playwright/test";
import { expect, test, type Workspace } from "./fixtures/account";
import { shownBox, submitted } from "./helpers";

type Db = Parameters<Parameters<typeof test>[2]>[0]["db"];

/** No hyphen and no space, so nothing but a break inside the word can wrap it; two of them differ only near the end. */
const longAddress = (end: "one" | "two") => `northernregionaccountsteamsharedinboxnumber${end}@logisticsanddistributioncooperative.example.test`;
const LONG_NAME = "Maximiliane Alexandra Konstantinopoulos Vanderbilt de la Santissima Trinidad Wolfeschlegelsteinhaus";
/** An ordinary address. User rows outlive a workspace, so each one is this test's own. */
const shortAddress = (workspace: Workspace, who = "ada.lovelace") => `${who}.${workspace.id.slice(0, 6)}@example.test`;

async function seedMember(db: Db, workspace: Workspace, name: string, email: string) {
  const id = crypto.randomUUID();
  await db`insert into "user" (id, name, email) values (${id}, ${name}, ${email})`;
  await db`insert into workspace_members (workspace_id, user_id, role) values (${workspace.id}, ${id}, 'member')`;
}

/** Oldest first on the page, so the first address here is the first row. Without a sender an invite is not valid. */
async function seedInvites(db: Db, workspace: Workspace, emails: string[], { valid = true } = {}) {
  for (const [i, email] of emails.entries()) {
    await db`insert into workspace_invites (workspace_id, email, token, invited_by, created_at, expires_at)
      values (${workspace.id}, ${email}, ${crypto.randomUUID()}, ${valid ? workspace.userId : null}, ${new Date(Date.now() - (emails.length - i) * 60_000)}, '2099-03-20T12:00:00Z')`;
  }
}

const inviteRow = (page: Page, email: string) => page.getByTestId("invite-row").filter({ hasText: email });
const memberRow = (page: Page, text: string) => page.getByTestId("member-row").filter({ hasText: text });
const heading = (page: Page) => page.getByRole("heading", { name: "Pending invites" });
const toast = (page: Page) => page.getByTestId("entry-toast");

/** How many lines the element's text is drawn on, once it is shown: a part of the page may still be on its way. */
async function lines(text: Locator) {
  await expect(text).toBeVisible();
  return text.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
  });
}

/** Nothing of the element is cut or runs past the window, and the page does not scroll sideways. */
async function expectInside(element: Locator) {
  await expect(element).toBeVisible();
  const over = await element.evaluate((el) => ({
    cut: el.scrollWidth - el.clientWidth,
    past: Math.round(el.getBoundingClientRect().right - document.documentElement.clientWidth),
    left: Math.round(el.getBoundingClientRect().left),
    sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }));
  expect(over.cut).toBeLessThanOrEqual(1);
  expect(over.past).toBeLessThanOrEqual(0);
  expect(over.left).toBeGreaterThanOrEqual(0);
  expect(over.sideways).toBeLessThanOrEqual(0);
}

/** Every element that takes the focus from now on, in order: the dialog by its role, a button by its words. */
async function focusTrail(page: Page) {
  const trail = await page.evaluateHandle(() => {
    const seen: string[] = [];
    document.addEventListener("focusin", (e) => seen.push((e.target as Element).getAttribute("role") ?? (e.target as Element).textContent ?? ""), true);
    return seen;
  });
  return () => trail.jsonValue();
}

for (const width of [375, 1440]) {
  test(`two long invite addresses can be read in full at ${width}`, async ({ page, db, workspace }) => {
    await seedInvites(db, workspace, [longAddress("one"), longAddress("two")]);
    await page.setViewportSize({ width, height: 812 });
    await page.goto("/team?tab=invites");
    for (const end of ["one", "two"] as const) await expectInside(inviteRow(page, longAddress(end)).getByText(longAddress(end)));
  });
}

test("a long name and address get the width of a member's row at 320", async ({ page, db, workspace }) => {
  const email = `maximiliane.konstantinopoulos.${workspace.id.slice(0, 8)}@logistics.example.test`;
  await seedMember(db, workspace, LONG_NAME, email);
  await page.setViewportSize({ width: 320, height: 812 });
  await page.goto("/team");
  const row = memberRow(page, LONG_NAME);
  const [whole, name, address, role, menu] = await Promise.all(
    [row, row.getByText(LONG_NAME), row.getByText(email), row.getByLabel(`Role for ${LONG_NAME}`), row.getByRole("button", { name: `More actions for ${LONG_NAME}` })].map(shownBox),
  );
  for (const text of [name!, address!]) expect(text.width).toBeGreaterThan(whole!.width * 0.7);
  // The role and the menu are on a line of their own, under the address.
  for (const control of [role!, menu!]) expect(control.y).toBeGreaterThanOrEqual(address!.y + address!.height);
  await expectInside(row);
  // Tab goes along that line as it is read: the role, then the menu.
  await row.getByLabel(`Role for ${LONG_NAME}`).focus();
  await page.keyboard.press("Tab");
  await expect(row.getByRole("button", { name: `More actions for ${LONG_NAME}` })).toBeFocused();
});

for (const width of [320, 375]) {
  test(`a short address stays on one line at ${width}`, async ({ page, db, workspace }) => {
    const [email, invited] = [shortAddress(workspace), shortAddress(workspace, "new.hire")];
    await seedMember(db, workspace, "Ada Lovelace", email);
    await seedInvites(db, workspace, [invited]);
    await page.setViewportSize({ width, height: 812 });
    await page.goto("/team");
    expect(await lines(memberRow(page, email).getByText(email))).toBe(1);
    await page.goto("/team?tab=invites");
    expect(await lines(inviteRow(page, invited).getByText(invited))).toBe(1);
  });
}

test("at 375 a long address wraps inside the Revoke dialog, and once the person has joined nothing offers to revoke", async ({ page, db, workspace }) => {
  const email = longAddress("one");
  await seedInvites(db, workspace, [email]);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/team?tab=invites");
  await page.getByRole("button", { name: `More actions for ${email}` }).click();
  await page.getByRole("menuitem", { name: "Revoke invite" }).click();
  const dialog = page.getByRole("dialog");
  const title = dialog.getByRole("heading");
  await expectInside(title);
  await expectInside(dialog);
  // The title stays clear of the close button in the corner.
  const [words, close] = await Promise.all([title, dialog.getByRole("button", { name: "Close" })].map(shownBox));
  const textRight = await title.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    return Math.max(...[...range.getClientRects()].map((r) => r.right));
  });
  expect(textRight).toBeLessThanOrEqual(close!.x);
  expect(words!.x).toBeGreaterThanOrEqual(0);

  // The person accepts while the question is open.
  await db`update workspace_invites set accepted_at = now() where workspace_id = ${workspace.id}`;
  const trail = await focusTrail(page);
  await submitted(page, () => dialog.getByRole("button", { name: "Revoke invite" }).click());
  await expect(dialog.getByRole("alert")).toContainText(`${email} has already joined this workspace`);
  await expectInside(dialog.getByRole("alert"));
  await expectInside(dialog);
  await expect(dialog).not.toContainText("You can invite this address again");
  await expect(dialog.getByRole("button", { name: "Revoke invite" })).toHaveCount(0);
  // From the pressed button straight to Cancel. Anywhere in between, and the dialog's focus keeper takes over, whose own
  // next frame can take the focus back after Cancel had it.
  expect(await trail()).toEqual(["Revoke invite", "Cancel"]);
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(heading(page)).toBeFocused();
});

test("Keep says what happened, inside a phone's screen, and leaves focus in the row", async ({ page, db, workspace }) => {
  const email = longAddress("one");
  await seedInvites(db, workspace, [email], { valid: false });
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/team?tab=invites");
  await inviteRow(page, email).getByRole("button", { name: "Keep invite" }).focus();
  await submitted(page, () => page.keyboard.press("Enter"));
  await expect(toast(page)).toHaveText(`Kept the invite for ${email}.`);
  await expectInside(toast(page));
  await expect(page.getByRole("button", { name: "Keep invite" })).toHaveCount(0);
  await expect(inviteRow(page, email).getByRole("button", { name: `Copy link for ${email}` })).toBeFocused();
});

test("a refused Keep says why and focus stays on its button", async ({ page, db, workspace }) => {
  const email = shortAddress(workspace);
  await seedInvites(db, workspace, [email], { valid: false });
  await page.goto("/team?tab=invites");
  const keep = inviteRow(page, email).getByRole("button", { name: "Keep invite" });
  await expect(keep).toBeVisible();
  // Accepted behind the open page: there is no pending invite to keep.
  await db`update workspace_invites set accepted_at = now() where workspace_id = ${workspace.id}`;
  await keep.focus();
  await submitted(page, () => page.keyboard.press("Enter"));
  await expect(inviteRow(page, email).getByRole("alert")).toBeVisible();
  await expect(keep).toBeFocused();
  await expect(toast(page)).toHaveCount(0);
});

for (const width of [1440, 375]) {
  test(`Revoke by keyboard at ${width}: cancelled or refused, focus returns to what asked; done, it is on the next row`, async ({ page, db, workspace }) => {
    const [first, second] = [shortAddress(workspace, "first"), shortAddress(workspace, "second")];
    await seedInvites(db, workspace, [first, second]);
    await page.setViewportSize({ width, height: 812 });
    await page.goto("/team?tab=invites");
    const opener = page.getByRole("button", { name: width < 640 ? `More actions for ${first}` : `Revoke the invite for ${first}` });
    const dialog = page.getByRole("dialog");
    const ask = async () => {
      await opener.focus();
      await page.keyboard.press("Enter");
      if (width < 640) {
        await expect(page.getByRole("menuitem", { name: "Revoke invite" })).toBeFocused();
        await page.keyboard.press("Enter");
      }
      await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();
    };

    await ask();
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();

    await ask();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();

    // The role is taken away behind the open page, so the server refuses.
    await db`update workspace_members set role = 'member' where workspace_id = ${workspace.id} and user_id = ${workspace.userId}`;
    await ask();
    await submitted(page, () => dialog.getByRole("button", { name: "Revoke invite" }).click());
    await expect(dialog.getByRole("alert")).toHaveText("Only owners and admins can revoke invites.");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();

    await db`update workspace_members set role = 'owner' where workspace_id = ${workspace.id} and user_id = ${workspace.userId}`;
    await ask();
    await dialog.getByRole("button", { name: "Revoke invite" }).focus();
    await submitted(page, () => page.keyboard.press("Enter"));
    await expect(toast(page)).toHaveText(`Revoked the invite for ${first}.`);
    await expect(inviteRow(page, first)).toHaveCount(0);
    await expect(inviteRow(page, second).getByRole("button", { name: `Copy link for ${second}` })).toBeFocused();
  });
}

test("with 200 members and 50 invites the phone lists do not scroll sideways, and a revoke in the middle moves on", async ({ page, db, workspace }) => {
  const tail = workspace.id.slice(0, 8);
  await db`with people as (
      insert into "user" (id, name, email)
      select gen_random_uuid()::text, 'Team Member ' || n, 'member' || n || '.' || ${tail}::text || '@x.test' from generate_series(1, 199) n
      returning id
    )
    insert into workspace_members (workspace_id, user_id, role) select ${workspace.id}, id, 'member' from people`;
  const emails = Array.from({ length: 50 }, (_, i) => `invite${String(i).padStart(2, "0")}.${tail}@x.test`);
  await seedInvites(db, workspace, emails);
  await page.setViewportSize({ width: 320, height: 812 });
  await page.goto("/team");
  await expect(page.getByTestId("member-row")).toHaveCount(200);
  await expectInside(page.getByRole("region", { name: "Members" }));
  await page.goto("/team?tab=invites");
  await expect(page.getByTestId("invite-row")).toHaveCount(50);
  await expectInside(page.getByRole("region", { name: "Pending invites" }));
  await page.getByRole("button", { name: `More actions for ${emails[25]}` }).click();
  await page.getByRole("menuitem", { name: "Revoke invite" }).click();
  await submitted(page, () => page.getByRole("dialog").getByRole("button", { name: "Revoke invite" }).click());
  await expect(page.getByTestId("invite-row")).toHaveCount(49);
  await expect(inviteRow(page, emails[26]!).getByRole("button", { name: `Copy link for ${emails[26]}` })).toBeFocused();
});
