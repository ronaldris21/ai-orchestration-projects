// The top bar and the navigation sheet: the workspace switcher on a phone (CLK-118), menus that close (CLK-351).
import type { Page, Route } from "@playwright/test";
import type postgres from "postgres";
import { expect, test, type Workspace } from "./fixtures/account";
import { submitted } from "./helpers";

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

/** Holds the switch posted from /tags until the returned function is called, then ends it as `end` does. */
async function holdSwitch(page: Page, end: (route: Route) => Promise<void>) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => url.pathname === "/tags",
    async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      await held;
      await end(route);
    },
  );
  return release;
}

const FAILURES = [
  ["the server fails", (route: Route) => route.fulfill({ status: 500, contentType: "text/plain", body: "down" })],
  ["the connection is lost", (route: Route) => route.abort("internetdisconnected")],
] as const;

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

    // The switch is held at the server: the sheet waits for the answer, with the pressed item working and focused.
    const answer = await holdSwitch(page, (route) => route.continue());
    await other.click();
    await expect(other).toHaveAttribute("aria-busy", "true");
    await expect(other).toBeDisabled();
    await expect(other).toBeFocused();
    await expect(sheet).toBeVisible();
    answer();
    await expect(page).toHaveURL(/\/tracker$/);
    await expect(sheet).toBeHidden();
    const reopened = await openSheet(page);
    await expect(reopened.getByTestId("workspace-name")).toHaveText(LONG_NAME);
    expect(await pageWidth(page)).toBeLessThanOrEqual(375);
  });

  for (const [failure, end] of FAILURES) {
    test(`a slow switch from the sheet, sent once, says so there when ${failure}`, async ({ page, db, workspace }) => {
      await onlyWorkspaces(db, workspace, "Second workspace");
      await page.goto("/tags");
      const sheet = await openSheet(page);
      await sheet.getByTestId("workspace-switcher").locator("summary").click();
      const current = sheet.getByRole("menuitem", { name: workspace.name });
      const other = sheet.getByRole("menuitem", { name: "Second workspace" });
      const link = await sheet.getByRole("link", { name: "Settings" }).boundingBox();
      let posts = 0;
      page.on("request", (r) => r.method() === "POST" && new URL(r.url()).pathname === "/tags" && posts++);

      const answer = await holdSwitch(page, end);
      await other.click();
      await expect(other).toHaveAttribute("aria-busy", "true");
      await expect(other).toBeDisabled();
      await expect(current).toBeDisabled();
      // Neither a second choice nor a way out of the sheet while the switch is on its way.
      await other.press("Enter");
      await current.click({ force: true });
      await page.keyboard.press("Escape");
      await sheet.getByRole("button", { name: "Close" }).click();
      await page.mouse.click(link!.x + link!.width - 8, link!.y + link!.height / 2);
      await expect(sheet).toBeVisible();
      await expect(page).toHaveURL(/\/tags$/);
      await expect(sheet.getByRole("alert")).toHaveCount(0);

      await other.focus(); // those attempts moved it: the answer must leave it where it is
      answer();
      await expect(sheet.getByRole("alert")).toHaveText("Couldn't switch workspace. Try again.");
      await expect(sheet.getByRole("alert")).toBeInViewport({ ratio: 1 });
      await expect(sheet).toBeVisible();
      await expect(sheet.getByTestId("workspace-name")).toHaveText(workspace.name);
      await expect(other).toBeEnabled();
      await expect(other).not.toHaveAttribute("aria-busy");
      await expect(other).toBeFocused();
      expect(posts).toBe(1);
      expect(await pageWidth(page)).toBeLessThanOrEqual(375);

      // The same item sends it again, and a success closes the sheet.
      await page.unrouteAll();
      await other.click();
      await expect(page).toHaveURL(/\/tracker$/);
      await expect(sheet).toBeHidden();
      await expect((await openSheet(page)).getByTestId("workspace-name")).toHaveText("Second workspace");
    });
  }

  test("with one workspace the sheet shows its whole name and no control", async ({ page, db, workspace }) => {
    await onlyWorkspaces(db, workspace);
    await db`update workspaces set name = ${LONG_NAME} where id = ${workspace.id}`;
    await page.goto("/tracker");
    const sheet = await openSheet(page);
    const name = sheet.getByTestId("workspace-name");
    await expect(name).toHaveText(LONG_NAME);
    await expect(name).toBeInViewport({ ratio: 1 });
    // The top bar has no room for it here, so the sheet is the one place it can be read: not cut off.
    expect(await name.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    await expect(sheet.getByTestId("workspace-switcher")).toHaveCount(0);
    expect(await pageWidth(page)).toBeLessThanOrEqual(375);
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

// CLK-351: a menu left open covers the page that was opened from it.
const accountButton = (page: Page) => page.getByLabel("Account menu");
const profileLink = (page: Page) => page.getByRole("menuitem", { name: "Profile" });

for (const [from, what] of [["/tracker", "another page"], ["/profile", "the page you're already on"]] as const) {
  test(`the account menu closes when its link opens ${what}`, async ({ page }) => {
    await page.goto(from);
    await accountButton(page).click();
    await profileLink(page).click();
    await expect(page.getByRole("heading", { level: 1, name: "Profile" })).toBeVisible();
    await expect(profileLink(page)).toBeHidden();
    await expect(accountButton(page)).toBeFocused();
  });
}

test("the account menu closes after its link is chosen with the keyboard, and the focus is on its button", async ({ page }) => {
  await page.goto("/tracker");
  await accountButton(page).press("Enter");
  await page.keyboard.press("Tab");
  await expect(profileLink(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/profile$/);
  await expect(profileLink(page)).toBeHidden();
  await expect(accountButton(page)).toBeFocused();
});

// The workspace menu has no links: each of its items posts the switch, and the tracker opens in a shell made anew, so
// there is no button of the old menu to give the focus back to.
for (const [from, choice] of [["/tags", "another workspace"], ["/tracker", "the workspace you're already in"]] as const) {
  test(`the workspace menu closes when the tracker opens from it, choosing ${choice}`, async ({ page, db, workspace }) => {
    await onlyWorkspaces(db, workspace, "Second workspace");
    const name = choice === "another workspace" ? "Second workspace" : workspace.name;
    await page.goto(from);
    const button = page.getByTestId("workspace-switcher").locator("summary");
    await button.click();
    await submitted(page, () => page.getByRole("menuitem", { name }).click());
    await expect(page).toHaveURL(/\/tracker$/);
    await expect(page.getByTestId("workspace-name")).toHaveText(name);
    await expect(page.getByRole("menuitem", { name })).toBeHidden();
  });
}
