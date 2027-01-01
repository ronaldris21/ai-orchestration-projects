// What the two workspace specs (CLK-373, CLK-379) share: a second workspace of the test's user, another tab that
// switches to it through the menu, and the ways a header can go missing.
import type { Page } from "@playwright/test";
import type postgres from "postgres";
import { expect, type Workspace } from "./fixtures/account";
import { submitted } from "./helpers";

export const ELSEWHERE = "Elsewhere Studio";

/** Leaves the test's user with this test's workspace and one more, which is returned. */
export async function secondWorkspace(db: postgres.Sql, workspace: Workspace, name = ELSEWHERE): Promise<string> {
  await db`delete from workspace_members where user_id = ${workspace.userId} and workspace_id <> ${workspace.id}`;
  const [other] = await db<{ id: string }[]>`insert into workspaces (name) values (${name}) returning id`;
  await db`insert into workspace_members (workspace_id, user_id, role) values (${other!.id}, ${workspace.userId}, 'owner')`;
  return other!.id;
}

/** Switches through the top bar's menu of the tab on screen. */
export async function switchHere(page: Page, name: string) {
  await page.getByTestId("topbar").getByTestId("workspace-switcher").locator("summary").click();
  await submitted(page, () => page.getByTestId("topbar").getByRole("menuitem", { name }).click());
  await expect(page).toHaveURL(/\/tracker$/);
  await expect(page.getByTestId("topbar").getByTestId("workspace-name")).toHaveText(name);
}

/** The same in a tab of its own, which is closed again: `page` still shows what it showed. */
export async function switchInAnotherTab(page: Page, name: string) {
  const other = await page.context().newPage();
  await other.goto("/tags");
  await switchHere(other, name);
  await other.close();
  await page.bringToFront();
}

/** From now on this tab's actions reach the server without saying which workspace its page shows. */
export async function takeHeaderAway(page: Page) {
  await page.route("**/*", async (route) => {
    const headers = { ...route.request().headers() };
    if (!("x-action-workspace" in headers)) return route.fallback();
    delete headers["x-action-workspace"];
    await route.fallback({ headers });
  });
}

/** The sentence a refused write ends with, on a page that shows `name` while the session is elsewhere. */
export const showsAnother = (name: string) => `this page shows ${name}, but you are now in another workspace`;
export const NOT_TOLD = "Hourglass couldn't tell which workspace this page shows.";
export const MOVED = "You are now in another workspace than this page. Reload to go on.";
