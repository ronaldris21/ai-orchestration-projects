// CLK-448: the page where a person deletes their account. What the deletion itself does to the data is proved in
// tests/integration/account-deletion.test.ts. Who is deleted here signs up first: the shared account must stay.
import type { Browser, Locator, Page } from "@playwright/test";
import type postgres from "postgres";
import { expect, SIGNED_OUT, test } from "./fixtures/account";
import { logIn, PASSWORD, signInNewPerson, uniqueEmail } from "./helpers";
import { checkContained, checkItems } from "./ui-check/ui-check";

const TITLE = "Delete your account";
const DELETE = "Delete my account";

const password = (page: Page) => page.getByLabel("Your password");
const button = (page: Page) => page.getByRole("button", { name: DELETE });
const goes = (page: Page) => page.getByRole("region", { name: "Deleted with everything in them" }).getByRole("listitem");
const stays = (page: Page) => page.getByRole("region", { name: "Your time entries stay with the team in" }).getByRole("listitem");
const blocked = (page: Page) => page.getByRole("region", { name: "First, sort out the workspaces you share" });

async function open(page: Page) {
  await page.goto("/account/delete");
  await expect(page.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();
  await page.waitForLoadState("networkidle"); // hydrated
}

async function send(page: Page, typed: string) {
  await password(page).fill(typed);
  await button(page).click();
}

/** Somebody else's workspace, with this person in it. */
async function teamOf(db: postgres.Sql, userId: string, name: string): Promise<string> {
  const ownerId = crypto.randomUUID();
  await db`insert into "user" (id, name, email) values (${ownerId}, 'Team Lead', ${uniqueEmail("lead")})`;
  const [ws] = await db<{ id: string }[]>`insert into workspaces (name) values (${name}) returning id`;
  await db`insert into workspace_members (workspace_id, user_id, role) values (${ws!.id}, ${ownerId}, 'owner'), (${ws!.id}, ${userId}, 'member')`;
  return ws!.id;
}

/** The shared account collects workspaces from test to test: leaves it in this test's alone. */
const onlyIn = (db: postgres.Sql, userId: string, workspaceId: string | null) =>
  db`delete from workspace_members where user_id = ${userId} and workspace_id is distinct from ${workspaceId}`;

/** A new person in a browser of their own, in "Solo Studio", which is theirs alone, and two teams. */
async function newPerson(browser: Browser, db: postgres.Sql) {
  const context = await browser.newContext(SIGNED_OUT);
  const page = await context.newPage();
  const { email, userId } = await signInNewPerson(page, db, { email: uniqueEmail("leaving"), workspace: "Solo Studio" });
  const team = await teamOf(db, userId, "Harbor Team");
  await teamOf(db, userId, "Linden Team");
  return { page, context, email, userId, team };
}

/** Holds the page's own POSTs until the returned function is called, and counts them. */
async function holdPosts(page: Page) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const sent: string[] = [];
  await page.route("**/account/delete", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    sent.push(route.request().url());
    await gate;
    await route.continue();
  });
  return { release, sent };
}

test("from Profile: the page names what goes and what stays, and a wrong password changes nothing", async ({ browser, db }) => {
  const { page, context, userId } = await newPerson(browser, db);
  await page.goto("/profile");
  await page.getByRole("link", { name: "Delete my account" }).click();
  await expect(page).toHaveURL(/\/account\/delete$/);
  await expect(page.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();
  await expect(page.getByText("This can’t be undone.")).toBeVisible();
  await expect(goes(page)).toHaveText(["Solo Studio"]);
  await expect(stays(page)).toHaveText(["Harbor Team", "Linden Team"]);
  await expect(page.getByRole("link", { name: "Download them in Profile" })).toHaveAttribute("href", "/profile#your-data");

  await page.waitForLoadState("networkidle");
  const held = await holdPosts(page);
  await send(page, "not-the-password");
  await expect(button(page)).toHaveAttribute("aria-busy", "true");
  await expect(password(page)).not.toBeEditable();
  held.release();
  await expect(page.getByTestId("form-error")).toHaveText("That password is not correct.");
  await expect(password(page)).toBeFocused();
  await expect(password(page)).toHaveValue("");
  await expect(page).toHaveURL(/\/account\/delete$/);
  expect(await db`select 1 from "user" where id = ${userId} and deleted_at is null`).toHaveLength(1);
  await page.goto("/tracker");
  await expect(page).toHaveURL(/\/tracker$/);
  await context.close();
});

test("the right password deletes the account once, signs out every device and says what stays", async ({ browser, db }) => {
  const { page, context, email, userId, team } = await newPerson(browser, db);
  await db`insert into time_entries (workspace_id, user_id, description, started_at, ended_at, duration_seconds)
    values (${team}, ${userId}, 'Menu board', '2026-11-03T09:00:00Z', '2026-11-03T10:00:00Z', 3600)`;
  const second = await browser.newContext(SIGNED_OUT);
  const [other, late] = [await second.newPage(), await second.newPage()];
  await other.goto("/login");
  await logIn(other, email);
  await expect(other).toHaveURL(/\/tracker$/);
  await open(late);

  await open(page);
  const held = await holdPosts(page);
  await password(page).fill(PASSWORD);
  await button(page).dblclick();
  held.release();
  await expect(page).toHaveURL(/\/account\/deleted$/);
  expect(held.sent).toHaveLength(1);
  await expect(page.getByRole("heading", { level: 1, name: "Your account is deleted" })).toBeVisible();
  await expect(page.getByText("We keep the ten most recent")).toBeVisible();
  expect((await context.cookies()).filter((c) => c.name.endsWith("session_token"))).toEqual([]);
  expect(await db`select 1 from "user" where id = ${userId} and deleted_at is not null and name like 'Deleted person%'`).toHaveLength(1);
  expect(await db`select 1 from time_entries where workspace_id = ${team} and user_id = ${userId}`).toHaveLength(1);

  // The other device: a page that was open asks for a login and would come back; the next page does too.
  await send(late, PASSWORD);
  await expect(late).toHaveURL(/\/login\?next=%2Faccount%2Fdelete$/);
  await other.goto("/tracker");
  await expect(other).toHaveURL(/\/login/);
  await logIn(other, email);
  await expect(other.getByTestId("form-error")).toHaveText("Invalid email or password.");
  await Promise.all([context.close(), second.close()]);
});

test("without any workspace the page opens from /welcome, with no lists", async ({ page, db, workspace }) => {
  await db`update session set active_workspace_id = null where user_id = ${workspace.userId}`;
  await onlyIn(db, workspace.userId, null);
  await page.goto("/welcome");
  await page.getByRole("link", { name: "Delete my account" }).click();
  await expect(page).toHaveURL(/\/account\/delete$/);
  await expect(button(page)).toBeVisible();
  await expect(page.getByRole("listitem")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Download them in Profile" })).toHaveCount(0);
});

test("the owner of a shared workspace is told how to clear the way, and gets no form until then", async ({ page, db, workspace, addMember }) => {
  await onlyIn(db, workspace.userId, workspace.id);
  await addMember("Terry Teammate");
  await open(page);
  await expect(blocked(page).getByRole("listitem")).toHaveText([`${workspace.name}: 1 other person works there.`]);
  await expect(blocked(page).getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/settings");
  await expect(blocked(page).getByRole("link", { name: "Team" })).toHaveAttribute("href", "/team");
  await expect(button(page)).toHaveCount(0);

  await addMember("Uma Teammate");
  await open(page);
  await expect(blocked(page).getByRole("listitem")).toHaveText([`${workspace.name}: 2 other people work there.`]);

  // What the page asks for works: once they are out, the workspace is one that goes.
  await db`delete from workspace_members where workspace_id = ${workspace.id} and user_id <> ${workspace.userId}`;
  await open(page);
  await expect(blocked(page)).toHaveCount(0);
  await expect(goes(page)).toHaveText([workspace.name]);
  await expect(button(page)).toBeVisible();
});

test("a workspace that somebody joined meanwhile refuses the deletion, and the page shows it", async ({ page, db, workspace, addMember }) => {
  await onlyIn(db, workspace.userId, workspace.id);
  await open(page);
  await addMember("Terry Teammate");
  await send(page, PASSWORD);
  const refusal = page.getByTestId("form-error");
  await expect(refusal).toHaveText("Your account was not deleted: other people work in a workspace you own.");
  await expect(blocked(page).getByRole("listitem")).toHaveText([`${workspace.name}: 1 other person works there.`]);
  await expect(button(page)).toHaveCount(0);
  await expect(page.getByTestId("deletion-refused")).toBeFocused();
  expect(await db`select 1 from "user" where id = ${workspace.userId} and deleted_at is null`).toHaveLength(1);
});

const OUTDATED = "Your account was not deleted: this page was out of date. Check the account and the workspaces it names now, then try again.";
const alive = (db: postgres.Sql, emails: string[]) => db`select 1 from "user" where email in ${db(emails)} and deleted_at is null`;

test("a page opened for one account deletes nothing once another is signed in, though both have the same password", async ({ browser, db }) => {
  const { page, context, email } = await newPerson(browser, db);
  await open(page);
  await expect(page.getByText(`You are deleting the account of ${email}.`)).toBeVisible();

  // The second tab: this browser is now somebody else's.
  await context.clearCookies();
  const tab = await context.newPage();
  const other = await signInNewPerson(tab, db, { email: uniqueEmail("second"), workspace: "Second Studio" });

  await send(page, PASSWORD);
  await expect(page.getByTestId("form-error")).toHaveText(OUTDATED);
  await expect(page).toHaveURL(/\/account\/delete$/);
  expect(await alive(db, [email, other.email])).toHaveLength(2);
  // The page now says whose account it is, and what goes with that one.
  await expect(page.getByText(`You are deleting the account of ${other.email}.`)).toBeVisible();
  await expect(goes(page)).toHaveText(["Second Studio"]);
  await send(page, PASSWORD);
  await expect(page).toHaveURL(/\/account\/deleted$/);
  expect(await alive(db, [email])).toHaveLength(1);
  expect(await alive(db, [other.email])).toHaveLength(0);
  await context.close();
});

test("a workspace made after the page opened is listed first, and goes only with the next press", async ({ browser, db }) => {
  const { page, context, email, userId } = await newPerson(browser, db);
  await open(page);
  const [late] = await db<{ id: string }[]>`insert into workspaces (name) values ('Made Meanwhile') returning id`;
  await db`insert into workspace_members (workspace_id, user_id, role) values (${late!.id}, ${userId}, 'owner')`;
  await send(page, PASSWORD);
  await expect(page.getByTestId("form-error")).toHaveText(OUTDATED);
  await expect(goes(page)).toHaveText(["Made Meanwhile", "Solo Studio"]);
  expect(await alive(db, [email])).toHaveLength(1);
  await send(page, PASSWORD);
  await expect(page).toHaveURL(/\/account\/deleted$/);
  expect(await db`select 1 from workspaces where id = ${late!.id} and purge_at is not null`).toHaveLength(1);
  await context.close();
});

test("a workspace they deleted before is named as one that nobody can restore then", async ({ browser, db }) => {
  const { page, context, userId } = await newPerson(browser, db);
  const [gone] = await db<{ id: string }[]>`insert into workspaces (name, purge_at) values ('Old Studio', now() + interval '10 days') returning id`;
  await db`insert into workspace_members (workspace_id, user_id, role) values (${gone!.id}, ${userId}, 'owner')`;
  await open(page);
  await expect(page.getByRole("region", { name: "Already deleted, and can then no longer be restored" }).getByRole("listitem")).toHaveText(["Old Studio"]);
  await expect(goes(page)).toHaveText(["Solo Studio"]);
  await context.close();
});

test("by keyboard: from the download link to the field, the button and the way back", async ({ page, db, workspace }) => {
  await onlyIn(db, workspace.userId, workspace.id);
  await open(page);
  const order: Locator[] = [page.getByRole("link", { name: "Download them in Profile" }), password(page), button(page), page.getByRole("link", { name: "Keep my account" })];
  for (const control of order) {
    await page.keyboard.press("Tab");
    await expect(control).toBeFocused();
  }
});

// The awkward rows of the ticket's scenes: many, a long name without spaces, a one-letter name, three short ones.
const LONG = "W".repeat(80);
const NAMES = [LONG, "A", "Bo", "Cy", "Di", ...Array.from({ length: 24 }, (_, i) => `Client workspace ${i + 1}`)];

for (const size of [{ width: 1440, height: 900 }, { width: 360, height: 740 }]) {
  test(`thirty workspaces can all be read at ${size.width}x${size.height}, and the button comes last`, async ({ page, db, workspace }) => {
    await onlyIn(db, workspace.userId, workspace.id);
    const rows = [{ id: workspace.id, name: workspace.name }];
    for (const name of NAMES) rows.push({ id: await teamOf(db, workspace.userId, name), name });
    await page.setViewportSize(size);
    await open(page);
    expect(await checkItems(page, "packed", { itemAttr: "data-workspace-id", items: rows })).toEqual([]);
    expect(await checkContained(page, "packed", "main")).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    const [list, press] = [await stays(page).last().boundingBox(), await button(page).boundingBox()];
    expect(press!.y).toBeGreaterThan(list!.y + list!.height);
  });
}

test.describe("signed out", () => {
  test.use(SIGNED_OUT);

  test("the last page is the same for everybody and the deletion page asks for a login first", async ({ page, account }) => {
    const res = await page.goto("/account/deleted");
    expect(res?.status()).toBe(200);
    await expect(page.getByRole("heading", { level: 1, name: "Your account is deleted" })).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    await expect(page.getByRole("link", { name: "Privacy" })).toHaveAttribute("href", "/privacy");

    await page.goto("/account/delete");
    await expect(page).toHaveURL(/\/login\?next=%2Faccount%2Fdelete$/);
    await logIn(page, account.email);
    await expect(page).toHaveURL(/\/account\/delete$/);
    await expect(page.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();
  });
});
