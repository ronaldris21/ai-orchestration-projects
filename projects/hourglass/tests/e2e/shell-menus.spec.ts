// The top bar and the navigation sheet: the workspace switcher on a phone (CLK-118).
import type { Page } from "@playwright/test";
import type postgres from "postgres";
import { expect, test, type Workspace } from "./fixtures/account";

const LONG_NAME = "Northwind-Consulting-and-Research-Partners-International-Holdings-Group-Ltd-EU"; // no break opportunity

/** The shared account collects a workspace per test: leave it this one, plus the ones named. */
async function onlyWorkspaces(db: postgres.Sql, workspace: Workspace, ...others: string[]) {
  await db`delete from workspace_members where user_id = ${workspace.userId} and workspace_id <> ${workspace.id}`;
  for (const name of others) {
    const [other] = await db<{ id: string }[]>`insert into workspaces (name) values (${name}) returning id`;
    await db`insert into workspace_members (workspace_id, user_id, role) values (${other!.id}, ${workspace.userId}, 'owner')`;
  }
}

async function openSheet(page: Page) {
  await page.getByRole("button", { name: "Open menu" }).click();
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("navigation", { name: "Main" })).toBeVisible();
  return sheet;
}

const pageWidth = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth);

test.describe("on a phone", () => {
  test.use({ viewport: { width: 375, height: 812 } });

  test("the navigation sheet switches the workspace, marks the current one and closes", async ({ page, db, workspace }) => {
    await onlyWorkspaces(db, workspace, LONG_NAME);
    await page.goto("/tags");
    const sheet = await openSheet(page);
    await expect(sheet.getByTestId("workspace-name")).toHaveText(workspace.name);
    await sheet.getByTestId("workspace-switcher").locator("summary").click();
    await expect(sheet.getByRole("menuitem", { name: workspace.name })).toHaveAttribute("aria-current", "true");
    const other = sheet.getByRole("menuitem", { name: LONG_NAME });
    await expect(other).not.toHaveAttribute("aria-current");
    await expect(other).toBeInViewport({ ratio: 1 });
    expect(await sheet.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    expect(await pageWidth(page)).toBeLessThanOrEqual(375);

    // The switch is held at the server: the sheet closes on the choice, not on the answer, and hands the focus back.
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(
      (url) => url.pathname === "/tags",
      async (route) => {
        if (route.request().method() === "POST") await held;
        await route.continue();
      },
    );
    await other.click();
    await expect(sheet).toBeHidden();
    await expect(page.getByRole("button", { name: "Open menu" })).toBeFocused();
    release();
    await expect(page).toHaveURL(/\/tracker$/);
    const reopened = await openSheet(page);
    await expect(reopened.getByTestId("workspace-name")).toHaveText(LONG_NAME);
    expect(await pageWidth(page)).toBeLessThanOrEqual(375);
  });

  test("with one workspace the sheet shows its name and no control", async ({ page, db, workspace }) => {
    await onlyWorkspaces(db, workspace);
    await page.goto("/tracker");
    const sheet = await openSheet(page);
    await expect(sheet.getByTestId("workspace-name")).toHaveText(workspace.name);
    await expect(sheet.getByTestId("workspace-name")).toBeVisible();
    await expect(sheet.getByTestId("workspace-switcher")).toHaveCount(0);
  });
});

test("from 640px the switcher is in the top bar only, not in the sheet too", async ({ page, db, workspace }) => {
  await onlyWorkspaces(db, workspace, "Second workspace");
  await page.setViewportSize({ width: 700, height: 800 });
  await page.goto("/tracker");
  await expect(page.getByTestId("topbar").getByTestId("workspace-switcher")).toBeVisible();
  await expect((await openSheet(page)).getByTestId("workspace-switcher")).toBeHidden();
});

for (const width of [375, 1440]) {
  test(`at ${width}px the top bar has no Help or Notifications button`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    await page.goto("/tracker");
    await expect(page.getByTestId("topbar").getByRole("button", { name: "Theme" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Help" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Notifications" })).toHaveCount(0);
  });
}
