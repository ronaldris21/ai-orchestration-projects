// CLK-373, CLK-379: one tab. While its own switch or Leave is on its way, the page is held still and a link ends on the
// new workspace with the menu and header around it. When the switch is lost or fails, or the session moves some other
// way, nothing is saved into a workspace the page does not show.
import type { Page, Route } from "@playwright/test";
import type postgres from "postgres";
import { MOVE_LIMIT_MS } from "../../src/lib/shown-workspace";
import { expect, test, type Workspace } from "./fixtures/account";
import { submitted } from "./helpers";
import { ELSEWHERE, MOVED, secondWorkspace, showsAnother, switchHere, switchInAnotherTab, takeHeaderAway } from "./workspace-tabs";

const NOT_CONFIRMED = "your change of workspace was not confirmed yet";

const topbar = (page: Page) => page.getByTestId("topbar");
const main = (page: Page) => page.locator("main");
const here = (page: Page) => topbar(page).getByTestId("workspace-name");
const link = (page: Page, name: string) => page.getByTestId("sidebar").getByRole("link", { name, exact: true });
const tagRows = (page: Page) => page.getByTestId("tag-row");

/** A second workspace, and a tag in each so that a page says which one it shows. */
async function twoWithTags(db: postgres.Sql, workspace: Workspace) {
  const other = await secondWorkspace(db, workspace);
  await db`insert into tags (workspace_id, name) values (${workspace.id}, 'Mine'), (${other}, 'Theirs')`;
  return other;
}
/** Where `name` was saved, among this test's two workspaces: the database is the whole run's. */
const added = async (db: postgres.Sql, name: string, both: string[]) => (await db<{ workspace_id: string }[]>`select workspace_id from tags where name = ${name} and workspace_id in ${db(both)}`).map((r) => r.workspace_id);

/** Holds the next action posted from `path` until the returned function is called, then ends it as `end` does. */
async function holdAction(page: Page, path: string, end: (route: Route, held: Promise<void>) => Promise<void>) {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  let holding = true;
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      if (!holding || route.request().method() !== "POST") return route.fallback();
      holding = false;
      await end(route, held);
    },
  );
  return release;
}
/** The server has done it; the answer is slow. */
const slowAnswer = async (route: Route, held: Promise<void>) => {
  const response = await route.fetch();
  await held;
  await route.fulfill({ response });
};
/** The server has not had it yet. */
const slowRequest = async (route: Route, held: Promise<void>) => {
  await held;
  await route.fallback();
};
/** The server has done it; the answer is lost. */
const lostAnswer = async (route: Route, held: Promise<void>) => {
  await route.fetch();
  await held;
  await route.abort("connectionreset");
};
const neverArrives = async (route: Route, held: Promise<void>) => {
  await held;
  await route.abort("internetdisconnected");
};

/** Presses `name` in the top bar's switcher without waiting for an answer. */
async function chooseHere(page: Page, name: string) {
  await topbar(page).getByTestId("workspace-switcher").locator("summary").click();
  await topbar(page).getByRole("menuitem", { name }).click();
}

/** On the new workspace, with the shell around the page and no error view. */
async function arrived(page: Page, name = ELSEWHERE) {
  await expect(here(page)).toHaveText(name);
  await expect(main(page)).not.toHaveAttribute("inert");
  await expect(page.getByText(MOVED)).toHaveCount(0);
}

async function addTag(page: Page, name: string) {
  await page.getByLabel("New tag name").fill(name);
  await page.getByRole("button", { name: "Add", exact: true }).click();
}

/** The drawer opens by itself to say how a switch failed: closed, so that the page can be used. */
async function closeDrawer(page: Page) {
  const drawer = page.getByRole("dialog");
  await expect(drawer.getByRole("alert")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
}

test("a link pressed while the switch is held ends on the new workspace, with its menu and header", async ({ page, db, workspace }) => {
  await twoWithTags(db, workspace);
  await page.goto("/tracker");
  const release = await holdAction(page, "/tracker", slowAnswer);
  await chooseHere(page, ELSEWHERE);
  await expect(main(page)).toHaveAttribute("inert", "");
  await link(page, "Tags").click();
  release();
  await arrived(page);
  await expect(tagRows(page)).toContainText(["Theirs"]);
});

// The question stays open, and modal, until Leave is answered: no link takes a press, so the router is asked to go.
test("a navigation while a Leave is held ends on the workspace that is left, with its menu and header", async ({ page, db, workspace, addMember }) => {
  await twoWithTags(db, workspace);
  // A workspace keeps an owner, so the one who leaves is an admin.
  const olga = await addMember("Olga Owner");
  await db`update workspace_members set role = 'owner' where workspace_id = ${workspace.id} and user_id = ${olga.userId}`;
  await db`update workspace_members set role = 'admin' where workspace_id = ${workspace.id} and user_id = ${workspace.userId}`;
  await page.goto("/team");
  const release = await holdAction(page, "/team", slowAnswer);
  await page.getByRole("button", { name: "Leave workspace" }).click();
  await page.getByRole("dialog", { name: /^Leave / }).getByRole("button", { name: "Leave workspace" }).click();
  await expect(main(page)).toHaveAttribute("inert", "");
  await page.evaluate(() => (window as unknown as { next: { router: { push(href: string): void } } }).next.router.push("/tags"));
  release();
  await arrived(page);
  await expect(tagRows(page)).toContainText(["Theirs"]);
});

test("while the switch is held the page takes nothing; once it is through, an add is saved in the new workspace", async ({ page, db, workspace }) => {
  const other = await twoWithTags(db, workspace);
  await page.goto("/tags");
  await page.getByLabel("New tag name").fill("Early");
  const release = await holdAction(page, "/tags", slowRequest);
  await chooseHere(page, ELSEWHERE);
  await expect(main(page)).toHaveAttribute("inert", "");
  // A press on Add and Enter in the field reach nothing: the add would have waited for the switch and then run.
  const add = (await page.getByRole("button", { name: "Add", exact: true }).boundingBox())!;
  await page.mouse.click(add.x + add.width / 2, add.y + add.height / 2);
  await page.getByLabel("New tag name").evaluate((field: HTMLInputElement) => field.focus());
  await page.keyboard.press("Enter");
  release();
  await expect(page).toHaveURL(/\/tracker$/);
  await arrived(page);
  expect(await added(db, "Early", [workspace.id, other])).toEqual([]);
  await link(page, "Tags").click();
  await addTag(page, "Later");
  await expect(tagRows(page).filter({ hasText: "Later" })).toBeVisible();
  expect(await added(db, "Later", [workspace.id, other])).toEqual([other]);
});

// The field saves when focus leaves it, so a person's edit always goes before the switch they press next.
test("a description typed just before the switch is saved where it was typed, and the switch goes through", async ({ page, db, workspace }) => {
  await secondWorkspace(db, workspace);
  await db`insert into time_entries (workspace_id, user_id, description, started_at) values (${workspace.id}, ${workspace.userId}, 'As it was', date_trunc('second', now()) - interval '1 hour')`;
  await page.goto("/tracker");
  const description = page.getByTestId("timer-bar").getByLabel("Description");
  await expect(description).toHaveValue("As it was");
  await description.fill("Typed just before");
  await switchHere(page, ELSEWHERE);
  await arrived(page);
  expect(await db`select description from time_entries where workspace_id = ${workspace.id}`).toEqual([{ description: "Typed just before" }]);
});

// The header is not held: its Stop is the write a person can still make while their switch is on its way.
test("Stop pressed in the header while the switch is held: the timer runs on, and the words say where", async ({ page, db, workspace }) => {
  const other = await secondWorkspace(db, workspace);
  await db`insert into time_entries (workspace_id, user_id, description, started_at) values (${workspace.id}, ${workspace.userId}, 'Running', date_trunc('second', now()) - interval '1 hour')`;
  await page.goto("/tags");
  const release = await holdAction(page, "/tags", slowAnswer);
  await chooseHere(page, ELSEWHERE);
  await expect(main(page)).toHaveAttribute("inert", "");
  // The server has switched; only its answer is still on the way.
  await expect.poll(async () => (await db<{ id: string }[]>`select active_workspace_id as id from session where user_id = ${workspace.userId}`).map((s) => s.id)).toEqual([other]);
  const refused = page.waitForResponse("**/tracker/stop");
  await page.getByTestId("header-timer").getByRole("button", { name: "Stop timer" }).click();
  expect((await refused).status()).toBe(409);
  release();
  await arrived(page);
  await expect(page.getByTestId("header-timer-notice")).toContainText(`Your timer is still running in ${workspace.name}.`);
  expect(await db`select workspace_id from time_entries where user_id = ${workspace.userId} and ended_at is null`).toEqual([{ workspace_id: workspace.id }]);
});

test("a switch that happened but whose answer was lost: an add is refused, and a link shows the Reload view", async ({ page, db, workspace }) => {
  const other = await twoWithTags(db, workspace);
  await page.goto("/tags");
  const release = await holdAction(page, "/tags", lostAnswer);
  await chooseHere(page, ELSEWHERE);
  release();
  await closeDrawer(page);
  await submitted(page, () => addTag(page, "Kept name"));
  await expect(page.locator("#add-tag-error")).toContainText(`Couldn't add Kept name, nothing was saved: ${NOT_CONFIRMED}`);
  await expect(page.getByLabel("New tag name")).toHaveValue("Kept name");
  expect(await added(db, "Kept name", [workspace.id, other])).toEqual([]);
  await link(page, "Clients").click();
  await expect(page.getByText(MOVED)).toBeVisible();
  await expect(topbar(page)).toBeVisible();
  await expect(link(page, "Tags")).toBeVisible();
  await page.getByRole("button", { name: "Reload" }).click();
  await expect(here(page)).toHaveText(ELSEWHERE);
  await expect(page.getByText(MOVED)).toHaveCount(0);
});

test("a switch that never reached the server changes nothing: an add is saved here, and a link opens", async ({ page, db, workspace }) => {
  const other = await twoWithTags(db, workspace);
  await page.goto("/tags");
  const release = await holdAction(page, "/tags", neverArrives);
  await chooseHere(page, ELSEWHERE);
  release();
  await closeDrawer(page);
  await addTag(page, "Stays");
  await expect(tagRows(page).filter({ hasText: "Stays" })).toBeVisible();
  expect(await added(db, "Stays", [workspace.id, other])).toEqual([workspace.id]);
  await link(page, "Clients").click();
  await expect(page.getByRole("heading", { level: 1, name: "Clients" })).toBeVisible();
  await arrived(page, workspace.name);
});

test("choosing the workspace already shown leaves the tab guarded: a later switch elsewhere still shows the Reload view", async ({ page, db, workspace }) => {
  await twoWithTags(db, workspace);
  await page.goto("/tags");
  await switchHere(page, workspace.name);
  await arrived(page, workspace.name);
  await switchInAnotherTab(page, ELSEWHERE);
  await link(page, "Tags").click();
  await expect(page.getByText(MOVED)).toBeVisible();
  await expect(tagRows(page)).toHaveCount(0);
});

test("removed from the workspace by someone else: an add is refused, and Reload shows one they belong to", async ({ page, db, workspace }) => {
  const other = await twoWithTags(db, workspace);
  await page.goto("/tags");
  await db`delete from workspace_members where workspace_id = ${workspace.id} and user_id = ${workspace.userId}`;
  await submitted(page, () => addTag(page, "Kept name"));
  await expect(page.locator("#add-tag-error")).toContainText(`Couldn't add Kept name, nothing was saved: ${showsAnother(workspace.name)}`);
  expect(await added(db, "Kept name", [workspace.id, other])).toEqual([]);
  await page.reload();
  await expect(here(page)).toHaveText(ELSEWHERE);
  await addTag(page, "Now here");
  await expect(tagRows(page).filter({ hasText: "Now here" })).toBeVisible();
  expect(await added(db, "Now here", [workspace.id, other])).toEqual([other]);
});

test("a switch, then an add, with the timer's own reads waiting, and Back: all in the new workspace, no error", async ({ page, db, workspace }) => {
  const other = await twoWithTags(db, workspace);
  await page.clock.install();
  await page.goto("/tags");
  await link(page, "Clients").click();
  await expect(page.getByRole("heading", { level: 1, name: "Clients" })).toBeVisible();
  await link(page, "Tags").click();
  await expect(page.getByRole("heading", { level: 1, name: "Tags" })).toBeVisible();
  const release = await holdAction(page, "/tags", slowRequest);
  await chooseHere(page, ELSEWHERE);
  await page.clock.runFor(11_000); // two of the header's reads fall due behind the switch
  release();
  await expect(page).toHaveURL(/\/tracker$/);
  await arrived(page);
  await link(page, "Tags").click();
  await addTag(page, "After");
  await expect(tagRows(page).filter({ hasText: "After" })).toBeVisible();
  expect(await added(db, "After", [workspace.id, other])).toEqual([other]);
  await page.goBack();
  await arrived(page);
});

// The limit gives the page back; a redirect that comes after it must still be taken for this tab's own.
test("an answer that comes after the limit still ends on the new workspace with its menu and header", async ({ page, db, workspace }) => {
  await twoWithTags(db, workspace);
  await page.clock.install();
  await page.goto("/tracker");
  const release = await holdAction(page, "/tracker", slowRequest);
  await chooseHere(page, ELSEWHERE);
  await expect(main(page)).toHaveAttribute("inert", "");
  await link(page, "Tags").click();
  await page.clock.fastForward(MOVE_LIMIT_MS + 1_000);
  await expect(main(page)).not.toHaveAttribute("inert");
  release();
  await arrived(page);
  await expect(tagRows(page)).toContainText(["Theirs"]);
});

// With one workspace there is no switcher to follow, so the words must not send the person to one.
test("Stop that does not say which workspace its page shows: the timer runs on, and the words say to reload", async ({ page, db, workspace }) => {
  await db`delete from workspace_members where user_id = ${workspace.userId} and workspace_id <> ${workspace.id}`;
  await db`insert into time_entries (workspace_id, user_id, description, started_at) values (${workspace.id}, ${workspace.userId}, 'Running', date_trunc('second', now()) - interval '1 hour')`;
  await page.goto("/tags");
  await takeHeaderAway(page);
  await page.route("**/tracker/stop", (route) => {
    const headers = { ...route.request().headers() };
    delete headers["x-action-workspace"];
    return route.fallback({ headers });
  });
  await page.getByTestId("header-timer").getByRole("button", { name: "Stop timer" }).click();
  await expect(page.getByTestId("header-timer-notice")).toContainText(`Your timer is still running in ${workspace.name}. Reload the page and stop it there. If this comes back, a browser extension may be blocking it.`);
  expect(await db`select 1 from time_entries where user_id = ${workspace.userId} and ended_at is null`).toHaveLength(1);
});
