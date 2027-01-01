// CLK-445: the owner deletes a workspace by typing its name, and where everybody is afterwards.
import type { Page } from "@playwright/test";
import type postgres from "postgres";
import { expect, SIGNED_OUT, test } from "./fixtures/account";
import { shownBox, signUp, submitted } from "./helpers";
import { ELSEWHERE, secondWorkspace, showsAnother, switchInAnotherTab } from "./workspace-tabs";

const opener = (page: Page) => page.locator("main").getByRole("button", { name: "Delete workspace" });
const dialogOf = (page: Page, name: string) => page.getByRole("dialog", { name: `Delete ${name}?` });
const field = (page: Page) => page.getByLabel("Type the workspace's name to confirm");
const confirm = (page: Page) => page.getByRole("dialog").getByRole("button", { name: "Delete workspace" });
const deleted = async (db: postgres.Sql, id: string) => (await db<{ purge_at: Date | null }[]>`select purge_at from workspaces where id = ${id}`)[0]!.purge_at !== null;

test("the owner deletes a workspace by typing its name and lands in their other one; a member lands in theirs", async ({ page, db, workspace, browser }) => {
  const other = await secondWorkspace(db, workspace);
  await db`insert into clients (workspace_id, name) values (${workspace.id}, 'Acme')`;
  const context = await browser.newContext(SIGNED_OUT);
  const member = await context.newPage();
  const { email } = await signUp(member, { workspace: "Member Solo" });
  const [person] = await db<{ id: string }[]>`select id from "user" where email = ${email}`;
  await db`insert into workspace_members (workspace_id, user_id) values (${workspace.id}, ${person!.id})`;
  await db`update session set active_workspace_id = ${workspace.id} where user_id = ${person!.id}`;
  await member.goto("/tags");
  await expect(member.getByTestId("workspace-name")).toHaveText(workspace.name);

  await page.goto("/settings");
  await opener(page).click();
  await expect(dialogOf(page, workspace.name)).toContainText("2 people lose access now. 0 time entries, 0 projects and 1 client are removed for good on ");
  await expect(field(page)).toBeFocused();
  await field(page).fill(workspace.name.toLowerCase());
  await expect(confirm(page)).toBeDisabled();
  await field(page).fill(workspace.name);
  await submitted(page, () => confirm(page).click());
  await expect(page).toHaveURL(/\/tracker$/);
  await expect(page.getByTestId("workspace-name")).toHaveText(ELSEWHERE);
  expect(await deleted(db, workspace.id)).toBe(true);
  expect(await deleted(db, other)).toBe(false);
  await page.getByTestId("topbar").getByTestId("workspace-switcher").locator("summary").click();
  await expect(page.getByTestId("topbar").getByRole("menuitem", { name: ELSEWHERE })).toBeVisible();
  await expect(page.getByTestId("topbar").getByRole("menuitem", { name: workspace.name })).toHaveCount(0);

  await member.goto("/tags");
  await expect(member.getByTestId("workspace-name")).toHaveText("Member Solo");
  await context.close();
});

test("someone with no other workspace gets the page to create one", async ({ page, db, workspace }) => {
  await db`delete from workspace_members where user_id = ${workspace.userId} and workspace_id <> ${workspace.id}`;
  await page.goto("/settings");
  await opener(page).click();
  await field(page).fill(workspace.name);
  await field(page).press("Enter");
  await expect(page).toHaveURL(/\/welcome$/);
  await page.goto("/reports/summary");
  await expect(page).toHaveURL(/\/welcome$/);
});

test("only the owner sees it, and an owner who no longer is one is refused in the dialog", async ({ page, db, workspace }) => {
  await page.goto("/settings");
  await opener(page).click();
  await field(page).fill(workspace.name);
  await db`update workspace_members set role = 'admin' where workspace_id = ${workspace.id} and user_id = ${workspace.userId}`;
  await submitted(page, () => confirm(page).click());
  await expect(dialogOf(page, workspace.name).getByRole("alert")).toHaveText("Only the owner can delete a workspace.");
  await expect(field(page)).toHaveValue(workspace.name);
  expect(await deleted(db, workspace.id)).toBe(false);

  for (const role of ["admin", "member"]) {
    await db`update workspace_members set role = ${role} where workspace_id = ${workspace.id} and user_id = ${workspace.userId}`;
    await page.goto("/settings");
    await expect(page.getByTestId("settings-workspace-name")).toHaveText(workspace.name);
    await expect(opener(page)).toHaveCount(0);
  }
});

test("a page left open on another workspace deletes neither", async ({ page, db, workspace }) => {
  const other = await secondWorkspace(db, workspace);
  await page.goto("/settings");
  await switchInAnotherTab(page, ELSEWHERE);
  await opener(page).click();
  await field(page).fill(workspace.name);
  await submitted(page, () => confirm(page).click());
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(showsAnother(workspace.name));
  expect([await deleted(db, workspace.id), await deleted(db, other)]).toEqual([false, false]);
});

test.describe("with the longest name, on a narrow phone", () => {
  const LONG = "W".repeat(80);
  test.use({ workspaceName: LONG, viewport: { width: 360, height: 740 } });

  test("the name wraps, everything stays in view, and the keyboard opens and closes it", async ({ page, db, workspace }) => {
    await page.goto("/settings");
    await opener(page).focus();
    await page.keyboard.press("Enter");
    const box = await shownBox(dialogOf(page, LONG));
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(740);
    expect(await page.getByRole("dialog").evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    await expect(field(page)).toBeFocused();
    await page.keyboard.type("WWW");
    await page.keyboard.press("Enter");
    await expect(dialogOf(page, LONG)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(opener(page)).toBeFocused();
    expect(await deleted(db, workspace.id)).toBe(false);
  });
});
