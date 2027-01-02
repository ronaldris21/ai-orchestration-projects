// CLK-446: the owner takes a deleted workspace back, from the profile and from the page to create one.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/account";
import { shownBox, submitted } from "./helpers";
import { ELSEWHERE, secondWorkspace } from "./workspace-tabs";

const list = (page: Page) => page.getByRole("region", { name: "Deleted workspaces" });
const restore = (page: Page, name: string) => list(page).getByRole("button", { name: `Restore ${name}`, exact: true });

async function deleteIt(page: Page, name: string) {
  await page.goto("/settings");
  await page.locator("main").getByRole("button", { name: "Delete workspace" }).click();
  await page.getByLabel("Type the workspace's name to confirm").fill(name);
  await submitted(page, () => page.getByRole("dialog").getByRole("button", { name: "Delete workspace" }).click());
}

test("someone who deleted their only workspace restores it from the page to create one, with its entries", async ({ page, db, workspace }) => {
  await db`delete from workspace_members where user_id = ${workspace.userId} and workspace_id <> ${workspace.id}`;
  await db`insert into time_entries (workspace_id, user_id, description, started_at, ended_at, duration_seconds)
    values (${workspace.id}, ${workspace.userId}, 'Kept through it', date_trunc('second', now()) - interval '2 hours', date_trunc('second', now()) - interval '1 hour', 3600)`;
  await deleteIt(page, workspace.name);
  await expect(page).toHaveURL(/\/welcome$/);
  await expect(list(page)).toContainText(workspace.name);
  await expect(list(page)).toContainText(/Removed for good on .*\d{4}/);

  await restore(page, workspace.name).click();
  await expect(page).toHaveURL(/\/tracker$/);
  await expect(page.getByTestId("workspace-name")).toHaveText(workspace.name);
  await expect(page.getByText("Kept through it")).toBeVisible();
});

test("from the profile it opens the restored workspace, and the list is gone", async ({ page, db, workspace }) => {
  await secondWorkspace(db, workspace);
  await page.goto("/profile");
  await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();
  await expect(list(page)).toHaveCount(0);
  await deleteIt(page, workspace.name);
  await expect(page).toHaveURL(/\/tracker$/);
  await expect(page.getByTestId("workspace-name")).toHaveText(ELSEWHERE);

  await page.goto("/profile");
  await restore(page, workspace.name).click();
  await expect(page).toHaveURL(/\/tracker$/);
  await expect(page.getByTestId("topbar").getByTestId("workspace-name")).toHaveText(workspace.name);
  await page.goto("/profile");
  await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();
  await expect(list(page)).toHaveCount(0);
});

test("a second tab that still lists it opens it, and one whose date has passed is refused in its row", async ({ page, db, workspace }) => {
  const other = await secondWorkspace(db, workspace);
  const gone = await db<{ id: string }[]>`insert into workspaces (name, purge_at) values ('Too Late Ltd', now() + interval '1 day') returning id`;
  await db`insert into workspace_members (workspace_id, user_id, role) values (${gone[0]!.id}, ${workspace.userId}, 'owner')`;
  await db`update workspaces set purge_at = now() + interval '2 days' where id = ${workspace.id}`;
  await page.goto("/profile");
  await expect(list(page).getByRole("listitem")).toHaveCount(2);

  await db`update workspaces set purge_at = now() - interval '1 second' where id = ${gone[0]!.id}`;
  await restore(page, "Too Late Ltd").focus();
  await submitted(page, () => page.keyboard.press("Enter"));
  await expect(list(page).getByRole("listitem").filter({ hasText: "Too Late Ltd" }).getByRole("alert")).toHaveText("This workspace can't be restored anymore.");
  await expect(restore(page, "Too Late Ltd")).toBeFocused();
  await expect(page.getByTestId("topbar").getByTestId("workspace-name")).toHaveText(ELSEWHERE);

  // Restored in another tab meanwhile.
  await db`update workspaces set purge_at = null where id = ${workspace.id}`;
  await restore(page, workspace.name).click();
  await expect(page).toHaveURL(/\/tracker$/);
  await expect(page.getByTestId("topbar").getByTestId("workspace-name")).toHaveText(workspace.name);
  expect(other).not.toBe(workspace.id);
});

test("an admin of a deleted workspace is not shown it", async ({ page, db, workspace }) => {
  await secondWorkspace(db, workspace);
  await db`update workspace_members set role = 'admin' where workspace_id = ${workspace.id} and user_id = ${workspace.userId}`;
  await db`update workspaces set purge_at = now() + interval '2 days' where id = ${workspace.id}`;
  await page.goto("/profile");
  await expect(page.getByRole("heading", { name: "Profile" })).toBeVisible();
  await expect(list(page)).toHaveCount(0);
});

test.describe("on a narrow phone", () => {
  test.use({ viewport: { width: 360, height: 740 } });

  test("the longest name wraps beside its button, and twenty rows scroll with the page", async ({ page, db, workspace }) => {
    await db`delete from workspace_members where user_id = ${workspace.userId}`;
    const LONG = "W".repeat(80);
    const names = [LONG, "B", ...Array.from({ length: 18 }, (_, i) => `Studio ${i + 1}`)];
    for (const [i, name] of names.entries()) {
      const [row] = await db<{ id: string }[]>`insert into workspaces (name, purge_at) values (${name}, now() + interval '13 days' - ${i} * interval '1 minute') returning id`;
      await db`insert into workspace_members (workspace_id, user_id, role) values (${row!.id}, ${workspace.userId}, 'owner')`;
    }
    await page.goto("/welcome");
    await expect(list(page).getByRole("listitem")).toHaveCount(20);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    const box = await shownBox(restore(page, LONG));
    expect(box.x + box.width).toBeLessThanOrEqual(360);

    await page.getByRole("button", { name: "Log out" }).focus();
    await page.keyboard.press("Tab");
    await expect(restore(page, LONG)).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(restore(page, "B")).toBeFocused();
    await restore(page, "Studio 18").scrollIntoViewIfNeeded();
    await expect(restore(page, "Studio 18")).toBeInViewport();
  });
});
