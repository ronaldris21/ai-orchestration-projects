// CLK-378: another tab switches workspace while this one shows a running timer. A Stop here finds no timer in the new
// workspace, and must not say it was already stopped: it runs on in the workspace where it was started.
import type { Page } from "@playwright/test";
import type postgres from "postgres";
import { expect, test, type Workspace } from "./fixtures/account";
import { submitted } from "./helpers";

const WORK = "Writing the proposal";
const ELSEWHERE = "Other workspace";

/** A timer running for an hour in the test's workspace, for a user who is also in another one. */
async function seedRunning(db: postgres.Sql, { id: workspaceId, userId }: Workspace): Promise<string> {
  await db`delete from workspace_members where user_id = ${userId} and workspace_id <> ${workspaceId}`;
  const [other] = await db<{ id: string }[]>`insert into workspaces (name) values (${ELSEWHERE}) returning id`;
  await db`insert into workspace_members (workspace_id, user_id, role) values (${other!.id}, ${userId}, 'owner')`;
  const [row] = await db<{ id: string }[]>`insert into time_entries (workspace_id, user_id, description, started_at)
    values (${workspaceId}, ${userId}, ${WORK}, date_trunc('second', now()) - interval '1 hour') returning id`;
  return row!.id;
}

const isRunning = async (db: postgres.Sql, id: string) => (await db<{ running: boolean }[]>`select ended_at is null as running from time_entries where id = ${id}`)[0]!.running;

async function switchTo(page: Page, name: string) {
  await page.getByTestId("topbar").getByTestId("workspace-switcher").locator("summary").click();
  await submitted(page, () => page.getByRole("menuitem", { name }).click());
  await expect(page).toHaveURL(/\/tracker$/);
  await expect(page.getByTestId("topbar").getByTestId("workspace-name")).toHaveText(name);
}

const PLACES = {
  "the header": { path: "/tags", shown: "header-timer", stop: "Stop timer", message: "header-timer-notice" },
  "the timer bar": { path: "/tracker", shown: "timer-bar", stop: "Stop", message: "timer-toast" },
} as const;

for (const [where, { path, shown, stop, message }] of Object.entries(PLACES)) {
  test(`after another tab switched workspace, Stop in ${where} says where the timer still runs`, async ({ page, db, workspace }) => {
    const id = await seedRunning(db, workspace);
    // The clock moves only when told to, so the bar's own read every 30 s can't come between the switch and Stop.
    await page.clock.install();
    await page.goto(path);
    const button = page.getByTestId(shown).getByRole("button", { name: stop, exact: true });
    await expect(button).toBeEnabled();
    await page.clock.pauseAt(Date.now() + 1_000);

    const other = await page.context().newPage();
    await other.goto("/tags");
    await switchTo(other, ELSEWHERE);

    await button.click();
    const said = page.getByTestId(message);
    // The message, or the second a failed Stop waits before it says so.
    await expect(async () => {
      await page.clock.runFor(500);
      await expect(said).toBeVisible({ timeout: 100 });
    }).toPass();
    await expect(said).toContainText(`Your timer is still running in ${workspace.name}. Switch to ${workspace.name} to stop it.`);
    await expect(said).not.toContainText(/reload|already stopped/i);
    await expect(button).toBeEnabled();
    expect(await isRunning(db, id)).toBe(true);

    // It stays, also when the bar's next read finds no timer in the new workspace.
    await page.clock.runFor(31_000);
    await expect(said).toContainText(`Switch to ${workspace.name} to stop it.`);

    // What it says to do works, in this same tab, and then it is gone.
    await page.clock.resume();
    await switchTo(page, workspace.name);
    await expect(said).toHaveCount(0);
    await page.getByTestId("timer-bar").getByRole("button", { name: "Stop", exact: true }).click();
    await expect.poll(() => isRunning(db, id)).toBe(false);
  });
}

test("the message can be closed, and goes by itself once the timer was stopped where it runs", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace);
  await page.goto("/tags");
  const button = page.getByTestId("header-timer").getByRole("button", { name: "Stop timer" });
  await expect(button).toBeEnabled();
  const other = await page.context().newPage();
  await other.goto("/tags");
  await switchTo(other, ELSEWHERE);

  const said = page.getByTestId("header-timer-notice");
  await button.click();
  await expect(said).toContainText("still running");
  await said.getByRole("button", { name: "Dismiss" }).click();
  await expect(said).toHaveCount(0);

  await button.click();
  await expect(said).toContainText("still running");
  await switchTo(other, workspace.name);
  await other.getByTestId("timer-bar").getByRole("button", { name: "Stop", exact: true }).click();
  await expect.poll(() => isRunning(db, id)).toBe(false);
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(said).toHaveCount(0);
});

test("a next task typed after that Stop stays, and once back the bar says the timer runs and Start replaces it", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace);
  await page.clock.install();
  await page.goto("/tracker");
  const bar = page.getByTestId("timer-bar");
  const stop = bar.getByRole("button", { name: "Stop", exact: true });
  await expect(stop).toBeEnabled();
  await page.clock.pauseAt(Date.now() + 1_000);
  const other = await page.context().newPage();
  await other.goto("/tags");
  await switchTo(other, ELSEWHERE);

  await stop.click();
  await bar.getByLabel("Description").fill("Next task");
  const said = page.getByTestId("timer-toast");
  await expect(async () => {
    await page.clock.runFor(500);
    await expect(said).toBeVisible({ timeout: 100 });
  }).toPass();
  await expect(said).toContainText(`Switch to ${workspace.name} to stop it.`);
  await said.getByRole("button", { name: "Dismiss" }).click();

  await switchTo(other, workspace.name);
  await page.clock.runFor(31_000); // the bar's next read
  await expect(page.getByTestId("timer-still-running")).toHaveText("Your previous timer is still running. Start replaces it.");
  await expect(bar.getByLabel("Description")).toHaveValue("Next task");
  expect(await isRunning(db, id)).toBe(true);

  await page.clock.resume();
  await bar.getByRole("button", { name: "Start", exact: true }).click();
  await expect.poll(() => isRunning(db, id)).toBe(false);
  await expect(page.getByTestId("timer-still-running")).toHaveCount(0);
  await expect.poll(async () => (await db`select description from time_entries where workspace_id = ${workspace.id} and ended_at is null`).map((r) => r.description)).toEqual(["Next task"]);
});
