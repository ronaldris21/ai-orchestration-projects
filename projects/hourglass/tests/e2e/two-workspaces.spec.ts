// CLK-373, CLK-379: a tab still shows one workspace and another tab has switched to a second one. Nothing the first tab
// saves lands in either, it says so and keeps what was typed, and what it reads never mixes the two. Runs in the
// deploy's release gate: only a real build shows whether an action is told from a render (src/server/context.ts).
import type { Page } from "@playwright/test";
import type postgres from "postgres";
import { addDays, localDate, startOfLocalDay, startOfWeekDate } from "../../src/lib/time";
import { expect, test, type Workspace } from "./fixtures/account";
import { comeBack, logIn, submitted } from "./helpers";
import { inviteButton, inviteDialog } from "./team-steps";
import { ELSEWHERE, MOVED, NOT_TOLD, secondWorkspace, showsAnother, switchHere, switchInAnotherTab, takeHeaderAway } from "./workspace-tabs";

const timeZone = "UTC";
test.use({ timezoneId: timeZone });

type Table = "time_entries" | "tags" | "clients" | "projects" | "workspace_invites" | "workspace_members" | "workspaces";
type Both = { db: postgres.Sql; workspace: Workspace; other: string };

/** Every row of `table` in the two workspaces, so that "nothing changed" covers new, edited and removed rows. */
async function rows({ db, workspace, other }: Both, table: Table) {
  const key = table === "workspaces" ? "id" : "workspace_id";
  const found = await db`select * from ${db(table)} where ${db(key)} in ${db([workspace.id, other])}`;
  return found.map((r) => JSON.stringify(r)).sort();
}

const here = async ({ db, workspace }: Both, table: Table) => (await db`select * from ${db(table)} where workspace_id = ${workspace.id}`).length;

/**
 * `press` in a tab that is behind: refused with `said`, nothing changed in either workspace, and what was typed is still
 * there. Then the other tab switches back and the same press saves it here.
 */
async function refusedThenSaved(page: Page, both: Both, table: Table, press: () => Promise<unknown>, said: () => Promise<unknown>, typed: () => Promise<unknown>, saved: () => Promise<unknown>) {
  const before = await rows(both, table);
  await switchInAnotherTab(page, ELSEWHERE);
  await submitted(page, press);
  await said();
  await typed();
  expect(await rows(both, table)).toEqual(before);
  await switchInAnotherTab(page, both.workspace.name);
  await submitted(page, press);
  await saved();
}

const bar = (page: Page) => page.getByTestId("timer-bar");
const barToast = (page: Page) => page.getByTestId("timer-toast");

async function pickInBar(page: Page) {
  await bar(page).getByLabel("Description").fill("Kept words");
  await bar(page).getByTestId("project-picker").click();
  await page.getByRole("option", { name: /Website/ }).click();
  await bar(page).getByTestId("tag-picker").click();
  await page.getByRole("option", { name: "Urgent", exact: true }).click();
  await page.keyboard.press("Escape");
}

async function barKeeps(page: Page) {
  await expect(bar(page).getByLabel("Description")).toHaveValue("Kept words");
  await expect(bar(page).getByTestId("project-picker")).toContainText("Website");
  await expect(bar(page).getByTestId("tag-picker")).toHaveAccessibleName(/Tags: Urgent/);
}

async function seedCatalog({ db, workspace }: Both) {
  await db`insert into projects (workspace_id, name, color) values (${workspace.id}, 'Website', '#2563eb')`;
  await db`insert into tags (workspace_id, name) values (${workspace.id}, 'Urgent')`;
}

test("Start in the old tab starts no timer in either workspace and keeps the draft", async ({ page, db, workspace }) => {
  const both = { db, workspace, other: await secondWorkspace(db, workspace) };
  await seedCatalog(both);
  await page.goto("/tracker");
  await pickInBar(page);
  await refusedThenSaved(
    page,
    both,
    "time_entries",
    () => bar(page).getByRole("button", { name: "Start", exact: true }).click(),
    () => expect(barToast(page)).toContainText(showsAnother(workspace.name)),
    () => barKeeps(page),
    async () => {
      await expect(bar(page).getByRole("button", { name: "Stop", exact: true })).toBeEnabled();
      await expect.poll(() => here(both, "time_entries")).toBe(1);
    },
  );
});

test("a manual entry from the old tab is saved in neither, and the form keeps it", async ({ page, db, workspace }) => {
  const both = { db, workspace, other: await secondWorkspace(db, workspace) };
  await page.goto("/tracker");
  await bar(page).getByRole("button", { name: "Manual mode" }).click();
  const field = (name: string) => bar(page).getByLabel(name, { exact: true });
  await bar(page).getByLabel("Description").fill("Client call");
  await field("Date").fill(addDays(localDate(new Date(), timeZone), -1));
  await field("Start time").fill("09:00");
  await field("End time").fill("10:30");
  await refusedThenSaved(
    page,
    both,
    "time_entries",
    () => bar(page).getByRole("button", { name: "Add", exact: true }).click(),
    () => expect(barToast(page)).toContainText(showsAnother(workspace.name)),
    () => expect(bar(page).getByLabel("Description")).toHaveValue("Client call"),
    () => expect.poll(() => here(both, "time_entries")).toBe(1),
  );
});

for (const noun of ["tag", "client"] as const) {
  test(`a ${noun} added from the old tab is saved in neither, and the name stays`, async ({ page, db, workspace }) => {
    const both = { db, workspace, other: await secondWorkspace(db, workspace) };
    await page.goto(`/${noun}s`);
    const name = page.getByLabel(`New ${noun} name`);
    await name.fill("Kept name");
    await refusedThenSaved(
      page,
      both,
      `${noun}s`,
      () => page.getByRole("button", { name: "Add", exact: true }).click(),
      () => expect(page.locator(`#add-${noun}-error`)).toContainText(`Couldn't add Kept name, nothing was saved: ${showsAnother(workspace.name)}`),
      () => expect(name).toHaveValue("Kept name"),
      () => expect(page.getByTestId(`${noun}-row`)).toContainText("Kept name"),
    );
  });
}

test("a project created from the old tab is saved in neither, and the dialog keeps it", async ({ page, db, workspace }) => {
  const both = { db, workspace, other: await secondWorkspace(db, workspace) };
  await page.goto("/projects");
  await page.getByRole("button", { name: "Create your first project" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Project name").fill("Kept project");
  await refusedThenSaved(
    page,
    both,
    "projects",
    () => dialog.getByRole("button", { name: "Create" }).click(),
    () => expect(dialog.getByTestId("project-form-error")).toContainText(`nothing was saved: ${showsAnother(workspace.name)}`),
    () => expect(dialog.getByLabel("Project name")).toHaveValue("Kept project"),
    () => expect(page.getByTestId("project-row")).toContainText("Kept project"),
  );
});

test("an invite from the old tab makes no link for either workspace", async ({ page, db, workspace }) => {
  const both = { db, workspace, other: await secondWorkspace(db, workspace) };
  await page.goto("/team");
  await inviteButton(page).click();
  const dialog = inviteDialog(page);
  await dialog.getByLabel("Add new member").fill("kept@example.test");
  await refusedThenSaved(
    page,
    both,
    "workspace_invites",
    () => dialog.getByRole("button", { name: "Create invite" }).click(),
    () => expect(dialog).toContainText(`Couldn't create the invite, nothing was saved: ${showsAnother(workspace.name)}`),
    async () => {
      await expect(dialog.getByLabel("Add new member")).toHaveValue("kept@example.test");
      await expect(dialog.getByTestId("invite-link")).toHaveCount(0);
    },
    () => expect(dialog.getByTestId("invite-link")).toBeVisible(),
  );
});

test("a rename from the old tab renames neither workspace", async ({ page, db, workspace }) => {
  const both = { db, workspace, other: await secondWorkspace(db, workspace) };
  await page.goto("/settings");
  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByLabel("Workspace name").fill(`${workspace.name} renamed`);
  const before = await rows(both, "workspaces");
  await switchInAnotherTab(page, ELSEWHERE);
  await submitted(page, () => page.getByRole("button", { name: "Save", exact: true }).click());
  await expect(page.getByText(`Couldn't rename the workspace, nothing was saved: ${showsAnother(workspace.name)}`)).toBeVisible();
  await expect(page.getByLabel("Workspace name")).toHaveValue(`${workspace.name} renamed`);
  expect(await rows(both, "workspaces")).toEqual(before);
  await switchInAnotherTab(page, workspace.name);
  await submitted(page, () => page.getByRole("button", { name: "Save", exact: true }).click());
  await expect(page.getByTestId("settings-workspace-name")).toHaveText(`${workspace.name} renamed`);
});

test("removing a person from the old tab removes them from neither", async ({ page, db, workspace, addMember }) => {
  const both = { db, workspace, other: await secondWorkspace(db, workspace) };
  const max = await addMember("Max Member");
  await db`insert into workspace_members (workspace_id, user_id, role) values (${both.other}, ${max.userId}, 'member')`;
  await page.goto("/team");
  await page.getByRole("button", { name: "Remove Max Member" }).click();
  const dialog = page.getByRole("dialog", { name: "Remove Max Member?" });
  await refusedThenSaved(
    page,
    both,
    "workspace_members",
    () => dialog.getByRole("button", { name: "Remove member" }).click(),
    () => expect(dialog).toContainText(`Couldn't remove Max Member, nothing was saved: ${showsAnother(workspace.name)}`),
    () => expect(dialog).toBeVisible(),
    () => expect(page.getByTestId("member-row")).toHaveCount(1),
  );
});

test("a timesheet cell typed in the old tab is saved in neither, and keeps what was typed", async ({ page, db, workspace }) => {
  const both = { db, workspace, other: await secondWorkspace(db, workspace) };
  const monday = addDays(startOfWeekDate(localDate(new Date(), timeZone), 1), -7);
  const [project] = await db<{ id: string }[]>`insert into projects (workspace_id, name, color) values (${workspace.id}, 'Website', '#2563eb') returning id`;
  const start = new Date(startOfLocalDay(monday, timeZone).getTime() + 9 * 3_600_000);
  await db`insert into time_entries (workspace_id, user_id, project_id, started_at, ended_at, duration_seconds)
    values (${workspace.id}, ${workspace.userId}, ${project!.id}, ${start}, ${new Date(start.getTime() + 3_600_000)}, 3600)`;
  await page.goto(`/timesheet?week=${monday}`);
  const cell = page.getByRole("textbox", { name: /^Website, Tue/ });
  await cell.fill("2");
  const before = await rows(both, "time_entries");
  await switchInAnotherTab(page, ELSEWHERE);
  await submitted(page, () => cell.press("Enter"));
  await expect(page.getByText(showsAnother(workspace.name))).toBeVisible();
  await expect(cell).toHaveValue("2");
  expect(await rows(both, "time_entries")).toEqual(before);
});

// The guard against a write taken for a render (with the two-tab cases above): this one needs no second workspace.
test("an add that does not say which workspace its page shows is saved nowhere", async ({ page, db, workspace }) => {
  await page.goto("/tags");
  await takeHeaderAway(page);
  const name = page.getByLabel("New tag name");
  await name.fill("Kept name");
  await submitted(page, () => page.getByRole("button", { name: "Add", exact: true }).click());
  await expect(page.locator("#add-tag-error")).toContainText(`Couldn't add Kept name, nothing was saved: ${NOT_TOLD}`);
  await expect(name).toHaveValue("Kept name");
  expect(await db`select 1 from tags where workspace_id = ${workspace.id}`).toHaveLength(0);
});

// A login opens the workspace last used (CLK-400). One the person was removed from meanwhile is not it.
test("a tab left on a workspace the person was removed from saves nothing after they log in again", async ({ page, db, account, workspace }) => {
  const other = await secondWorkspace(db, workspace);
  await page.goto("/tags");
  await switchHere(page, ELSEWHERE);
  await page.goto("/tags");
  await db`delete from workspace_members where workspace_id = ${other} and user_id = ${workspace.userId}`;
  // Only the session goes, as when it ends: what the browser remembers stays, and so does the worker's shared session.
  await page.context().clearCookies({ name: /session/ });
  const again = await page.context().newPage();
  await again.goto("/login");
  await logIn(again, account.email);
  await expect(again.getByTestId("topbar").getByTestId("workspace-name")).toHaveText(workspace.name);

  const name = page.getByLabel("New tag name");
  await name.fill("Kept name");
  await submitted(page, () => page.getByRole("button", { name: "Add", exact: true }).click());
  await expect(page.locator("#add-tag-error")).toContainText(`Couldn't add Kept name, nothing was saved: ${showsAnother(ELSEWHERE)}`);
  await expect(name).toHaveValue("Kept name");
  expect(await db`select 1 from tags where workspace_id in ${db([workspace.id, other])}`).toHaveLength(0);
});

const moved = async (page: Page) => {
  await expect(page.getByText(MOVED)).toBeVisible();
  // Inside the shell: the header and the menu are still there.
  await expect(page.getByTestId("topbar")).toBeVisible();
  await expect(page.getByTestId("sidebar").getByRole("navigation", { name: "Main" })).toBeVisible();
};

/** A tag in each workspace, so that a page that mixes them shows it. */
async function tagInEach({ db, workspace, other }: Both) {
  await db`insert into tags (workspace_id, name) values (${workspace.id}, 'Mine'), (${other}, 'Theirs')`;
}

test("a menu link in the old tab shows the Reload view inside the shell, and Reload shows the new workspace only", async ({ page, db, workspace }) => {
  const both = { db, workspace, other: await secondWorkspace(db, workspace) };
  await tagInEach(both);
  await page.goto("/tracker");
  await page.waitForLoadState("networkidle"); // hydrated, and the menu's pages prefetched
  await switchInAnotherTab(page, ELSEWHERE);
  // The page as it was: a prefetch refused in the background shows nothing.
  await expect(page.getByText(MOVED)).toHaveCount(0);
  await page.getByTestId("sidebar").getByRole("link", { name: "Tags" }).click();
  await moved(page);
  await expect(page.getByTestId("tag-row")).toHaveCount(0);
  await page.getByRole("button", { name: "Reload" }).click();
  await expect(page.getByTestId("topbar").getByTestId("workspace-name")).toHaveText(ELSEWHERE);
  await expect(page.getByTestId("tag-row")).toHaveCount(1);
  await expect(page.getByTestId("tag-row")).toContainText("Theirs");
});

test("a search in the old tab shows the Reload view, not the other workspace's rows", async ({ page, db, workspace }) => {
  const both = { db, workspace, other: await secondWorkspace(db, workspace) };
  await db`insert into clients (workspace_id, name) values (${workspace.id}, 'Acme Mine'), (${both.other}, 'Acme Theirs')`;
  await page.goto("/clients");
  await page.waitForLoadState("networkidle");
  await switchInAnotherTab(page, ELSEWHERE);
  await page.getByLabel("Search clients").fill("Acme");
  await moved(page);
  await expect(page.getByText("Acme Theirs")).toHaveCount(0);
});

const entry = (db: postgres.Sql, workspaceId: string, userId: string, description: string, daysAgo: number) => {
  const start = new Date(startOfLocalDay(addDays(localDate(new Date(), timeZone), -daysAgo), timeZone).getTime() + 60_000);
  return db`insert into time_entries (workspace_id, user_id, description, started_at, ended_at, duration_seconds)
    values (${workspaceId}, ${userId}, ${description}, ${start}, ${new Date(start.getTime() + 60_000)}, 60)`;
};

test("Load more in the old tab adds nothing and says why, and coming back to it leaves the page as it was", async ({ page, db, workspace }) => {
  const other = await secondWorkspace(db, workspace);
  await entry(db, workspace.id, workspace.userId, "Mine now", 0);
  await entry(db, workspace.id, workspace.userId, "Mine older", 20);
  await entry(db, other, workspace.userId, "Theirs now", 0);
  await page.goto("/tracker");
  await page.waitForLoadState("networkidle");
  const list = page.getByTestId("entry-row");
  await expect(list).toHaveCount(1);
  await switchInAnotherTab(page, ELSEWHERE);
  await submitted(page, () => comeBack(page));
  await submitted(page, () => page.getByRole("button", { name: "Load more" }).click());
  await expect(page.getByText(`Couldn't load more entries: ${showsAnother(workspace.name)}`)).toBeVisible();
  await expect(list).toHaveCount(1);
  await expect(list).toContainText("Mine now");
});

test("export in the old tab says why beside the button and saves no file", async ({ page, db, workspace }) => {
  const other = await secondWorkspace(db, workspace);
  await entry(db, workspace.id, workspace.userId, "Mine", 0);
  await entry(db, other, workspace.userId, "Theirs", 0);
  await page.goto("/reports/detailed");
  await page.waitForLoadState("networkidle");
  await switchInAnotherTab(page, ELSEWHERE);
  let saved = 0;
  page.on("download", () => saved++);
  const href = await page.getByRole("link", { name: "Export CSV" }).getAttribute("href");
  await page.getByRole("link", { name: "Export CSV" }).click();
  await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveText("This link is for a workspace you are not in now. Open the report again and export it there.");
  expect(saved).toBe(0);
  expect((await page.request.get(href!)).status()).toBe(409);
  const unnamed = await page.request.get(href!.replace(/&workspace=[^&]+/, ""));
  expect(unnamed.status()).toBe(409);
  expect(await unnamed.text()).toBe("This link doesn't say which workspace it is for. Open the report again and export it from there.");
});

test("the download on Profile says why in the old tab and saves no file", async ({ page, db, workspace }) => {
  await secondWorkspace(db, workspace);
  await entry(db, workspace.id, workspace.userId, "Mine", 0);
  await page.goto("/profile");
  await page.waitForLoadState("networkidle");
  await expect(page.getByText(`Every time entry you have stopped in ${workspace.name}, as a CSV file for spreadsheets.`)).toBeVisible();
  await switchInAnotherTab(page, ELSEWHERE);
  let saved = 0;
  page.on("download", () => saved++);
  await page.getByRole("button", { name: "Download my time entries" }).click();
  await expect(page.getByTestId("form-error")).toHaveText("This link is for a workspace you are not in now. Open your profile again and download from there.");
  expect(saved).toBe(0);
  const unnamed = await page.request.get("/profile/export");
  expect(unnamed.status()).toBe(409);
  expect(await unnamed.text()).toBe("This link doesn't say which workspace it is for. Open your profile and download from there.");
});

test("saving the profile from the old tab works, and the whole page is then the new workspace", async ({ page, db, workspace }) => {
  await secondWorkspace(db, workspace);
  await page.goto("/profile");
  await switchInAnotherTab(page, ELSEWHERE);
  await page.getByLabel("Name", { exact: true }).fill("Renamed Person");
  await submitted(page, () => page.getByRole("button", { name: "Save changes" }).click());
  await expect(page.getByRole("status").filter({ hasText: "Profile saved." })).toBeVisible();
  await expect(page.getByTestId("topbar").getByTestId("workspace-name")).toHaveText(ELSEWHERE);
  await expect(page.getByText(`stopped in ${ELSEWHERE},`)).toBeVisible();
});

test("a billable change refused in the old tab goes back to what was saved", async ({ page, db, workspace }) => {
  await secondWorkspace(db, workspace);
  await db`insert into time_entries (workspace_id, user_id, description, started_at) values (${workspace.id}, ${workspace.userId}, 'Running', date_trunc('second', now()) - interval '1 hour')`;
  await page.goto("/tracker");
  const mark = bar(page).getByRole("button", { name: "Billable" });
  await expect(bar(page).getByRole("button", { name: "Stop", exact: true })).toBeEnabled();
  await switchInAnotherTab(page, ELSEWHERE);
  await submitted(page, () => mark.click());
  await expect(barToast(page)).toContainText(showsAnother(workspace.name));
  await expect(mark).toHaveAttribute("aria-pressed", "false");
  expect(await db`select billable from time_entries where workspace_id = ${workspace.id}`).toEqual([{ billable: false }]);
});

// One timer per person: a Start elsewhere ends it. The old tab's Stop then has nothing to stop, and must not re-read
// the page it is on, which would replace all of it with the Reload view.
for (const [where, path, shown, stop, said] of [
  ["the header", "/tags", "header-timer", "Stop timer", "header-timer-notice"],
  ["the timer bar", "/tracker", "timer-bar", "Stop", "timer-toast"],
] as const) {
  test(`a timer a Start elsewhere has ended: Stop in ${where} of the old tab says so and leaves the page`, async ({ page, db, workspace }) => {
    const other = await secondWorkspace(db, workspace);
    const [row] = await db<{ id: string }[]>`insert into time_entries (workspace_id, user_id, description, started_at)
      values (${workspace.id}, ${workspace.userId}, 'Running', date_trunc('second', now()) - interval '1 hour') returning id`;
    await page.clock.install();
    await page.goto(path);
    const button = page.getByTestId(shown).getByRole("button", { name: stop, exact: true });
    await expect(button).toBeEnabled();
    await page.clock.pauseAt(Date.now() + 1_000);
    await db`update session set active_workspace_id = ${other} where user_id = ${workspace.userId}`;
    await db`update time_entries set ended_at = started_at + interval '1 hour', duration_seconds = 3600 where id = ${row!.id}`;
    await db`insert into time_entries (workspace_id, user_id, description, started_at) values (${other}, ${workspace.userId}, 'Next', date_trunc('second', now()))`;

    // The reads this press leads to: a page re-read here would be refused, and take the page away.
    const reread: string[] = [];
    page.on("request", (r) => {
      const h = r.headers();
      if (h["rsc"] && !h["next-router-prefetch"] && !h["next-action"]) reread.push(new URL(r.url()).pathname);
    });
    await button.click();
    await expect(async () => {
      await page.clock.runFor(500);
      await expect(page.getByTestId(said)).toContainText("This timer was already stopped, maybe in another tab.", { timeout: 100 });
    }).toPass();
    await page.clock.runFor(2_000);
    await expect(page.getByTestId("topbar").getByTestId("workspace-name")).toHaveText(workspace.name);
    expect(reread).toEqual([]);
    await expect(page.getByText(MOVED)).toHaveCount(0);
  });
}
