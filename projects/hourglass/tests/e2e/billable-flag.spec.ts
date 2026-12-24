import type { Locator, Page } from "@playwright/test";
import type postgres from "postgres";
import { expect, test, type Workspace } from "./fixtures/account";

// CLK-159. The rule: picking a project on an entry or draft that has none can turn `$` on, when the project is billable
// by default. Nothing but the person's own click turns `$` off.

const BILLED = "Retainer";
const UNBILLED = "Internal admin";

async function seedProjects(db: postgres.Sql, workspace: Workspace) {
  await db`
    insert into projects (workspace_id, name, color, billable_by_default) values
      (${workspace.id}, ${BILLED}, '#16a34a', true),
      (${workspace.id}, ${UNBILLED}, '#ea580c', false)`;
}

async function seedEntry(db: postgres.Sql, workspace: Workspace, project: string | null, billable: boolean) {
  await db`
    insert into time_entries (workspace_id, user_id, project_id, description, billable, started_at, ended_at, duration_seconds)
    values (${workspace.id}, ${workspace.userId}, (select id from projects where workspace_id = ${workspace.id} and name = ${project}),
      'Invoice run', ${billable}, now() - interval '2 hours', now() - interval '1 hour', 3600)`;
}

/** The workspace's newest entry, as saved. */
const saved = (db: postgres.Sql, workspace: Workspace) => async () =>
  (
    await db<{ project: string | null; billable: boolean }[]>`
      select p.name as project, e.billable from time_entries e left join projects p on p.id = e.project_id
      where e.workspace_id = ${workspace.id} order by e.created_at desc limit 1`
  )[0];

const timerBar = (page: Page) => page.getByTestId("timer-bar");
const entryRow = (page: Page) => page.getByTestId("entry-row").first();
const dollar = (scope: Locator) => scope.getByRole("button", { name: "Billable" });

async function pick(page: Page, scope: Locator, project: string) {
  await scope.getByTestId("project-picker").click();
  await page.getByRole("option", { name: project, exact: true }).click();
  await expect(scope.getByTestId("project-picker")).toContainText(project);
}

async function startTimer(page: Page) {
  await timerBar(page).getByRole("button", { name: "Start" }).click();
  await expect(timerBar(page).getByRole("button", { name: /^Stop/ })).toBeEnabled();
}

async function toggle(page: Page, scope: Locator, to: boolean) {
  await dollar(scope).click();
  await expect(dollar(scope)).toHaveAttribute("aria-pressed", String(to));
}

/** Each save lands before the next step: the entry starts non-billable, and a reload drops a save still queued. */
async function toggleAndSave(page: Page, db: postgres.Sql, workspace: Workspace, scope: Locator, toggles: boolean[]) {
  for (const to of toggles) {
    await toggle(page, scope, to);
    await expect.poll(saved(db, workspace)).toEqual({ project: null, billable: to });
  }
}

/** What is saved and what the screen shows, once the pick has landed. */
async function expectFlag(db: postgres.Sql, workspace: Workspace, scope: Locator, project: string, billable: boolean) {
  await expect.poll(saved(db, workspace)).toEqual({ project, billable });
  await expect(dollar(scope)).toHaveAttribute("aria-pressed", String(billable));
}

test.beforeEach(async ({ db, workspace }) => {
  await seedProjects(db, workspace);
});

test("a billable entry moved to a non-billable project stays billable in the entry row", async ({ page, db, workspace }) => {
  await seedEntry(db, workspace, BILLED, true);
  await page.goto("/tracker");
  await pick(page, entryRow(page), UNBILLED);
  await expectFlag(db, workspace, entryRow(page), UNBILLED, true);
  await page.reload();
  await expect(dollar(entryRow(page))).toHaveAttribute("aria-pressed", "true");
});

test("a billable draft and a billable running timer moved to a non-billable project stay billable in the timer bar", async ({ page, db, workspace }) => {
  await page.goto("/tracker");
  const bar = timerBar(page);
  await pick(page, bar, BILLED);
  await pick(page, bar, UNBILLED);
  await expect(dollar(bar)).toHaveAttribute("aria-pressed", "true");
  await startTimer(page);
  await expectFlag(db, workspace, bar, UNBILLED, true);
  await pick(page, bar, BILLED);
  await pick(page, bar, UNBILLED);
  await expectFlag(db, workspace, bar, UNBILLED, true);
});

test("an untouched running timer with no project takes the picked project's default", async ({ page, db, workspace }) => {
  await page.goto("/tracker");
  await startTimer(page);
  await pick(page, timerBar(page), BILLED);
  await expectFlag(db, workspace, timerBar(page), BILLED, true);
});

test("a $ clicked on a running timer is unchanged after a reload and a project pick", async ({ page, db, workspace }) => {
  await page.goto("/tracker");
  await startTimer(page);
  await toggle(page, timerBar(page), true);
  await expect.poll(saved(db, workspace)).toEqual({ project: null, billable: true });
  await page.reload();
  await pick(page, timerBar(page), UNBILLED);
  await expectFlag(db, workspace, timerBar(page), UNBILLED, true);
});

test("clearing a billable entry's project keeps $, and so does a non-billable project after it", async ({ page, db, workspace }) => {
  await seedEntry(db, workspace, BILLED, true);
  await page.goto("/tracker");
  await entryRow(page).getByTestId("project-picker").click();
  await page.getByRole("option", { name: "No project", exact: true }).click();
  await expect.poll(saved(db, workspace)).toEqual({ project: null, billable: true });
  await page.reload();
  await pick(page, entryRow(page), UNBILLED);
  await expectFlag(db, workspace, entryRow(page), UNBILLED, true);
});

// Two tabs: `$` is clicked on in one, then the other, which still shows it off, picks a project.
for (const project of [BILLED, UNBILLED]) {
  for (const { surface, scope } of [
    { surface: "an entry row", scope: entryRow },
    { surface: "the timer bar", scope: timerBar },
  ]) {
    test(`a pick of ${project} in a stale tab keeps the $ clicked on in another: ${surface}`, async ({ page, context, db, workspace }) => {
      if (scope === entryRow) await seedEntry(db, workspace, null, false);
      await page.goto("/tracker");
      if (scope === timerBar) await startTimer(page);
      const stale = await context.newPage();
      await stale.clock.install(); // its 5 s check for the running timer never fires
      await stale.goto("/tracker");
      await expect(dollar(scope(stale))).toHaveAttribute("aria-pressed", "false");
      await toggle(page, scope(page), true);
      await expect.poll(saved(db, workspace)).toEqual({ project: null, billable: true });
      await expect(dollar(scope(stale))).toHaveAttribute("aria-pressed", "false");
      await pick(stale, scope(stale), project);
      await expectFlag(db, workspace, scope(stale), project, true);
    });
  }
}

test("a draft's toggled $ is kept after the bar has checked for a running timer", async ({ page, db, workspace }) => {
  await page.goto("/tracker");
  const bar = timerBar(page);
  await toggle(page, bar, true);
  await toggle(page, bar, false);
  // The picker's projects load through a server action queued behind this check, so the bar has handled it by the pick.
  const checked = page.waitForResponse((r) => r.request().headers()["next-action"] !== undefined);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await checked;
  await pick(page, bar, BILLED);
  await expect(dollar(bar)).toHaveAttribute("aria-pressed", "false");
  await startTimer(page);
  await expectFlag(db, workspace, bar, BILLED, false);
});

test("in the manual form, a click on $ holds over a later project pick", async ({ page, db, workspace }) => {
  await page.goto("/tracker");
  await page.getByRole("button", { name: "Manual mode" }).click();
  const bar = timerBar(page);
  await bar.getByLabel("Description").fill("Late invoice");
  await toggle(page, bar, true);
  await toggle(page, bar, false);
  await pick(page, bar, BILLED);
  await expect(dollar(bar)).toHaveAttribute("aria-pressed", "false");
  await bar.getByLabel("Start time").fill("00:00");
  await bar.getByLabel("End time").fill("00:01");
  await bar.getByRole("button", { name: "Add" }).click();
  await expect.poll(saved(db, workspace)).toEqual({ project: BILLED, billable: false });
});
