// CLK-300: a running timer is visible, and stoppable, on every page.
import type { Locator, Page, Request } from "@playwright/test";
import type postgres from "postgres";
import { expect, test, type Workspace } from "./fixtures/account";
import { shownBox } from "./helpers";

// The server's clock can't be faked, so the user's zone is picked to make it about noon there: a timer started an hour
// ago is on today whatever time of day the run is.
const offset = 12 - new Date().getUTCHours();
test.use({ timezoneId: offset >= 0 ? `Etc/GMT-${offset}` : `Etc/GMT+${-offset}` });

const WORK = "Writing the proposal";
const PAGES = ["/timesheet", "/calendar", "/reports/summary", "/reports/detailed", "/reports/weekly", "/projects", "/clients", "/tags", "/team", "/settings", "/profile"];

const chip = (page: Page) => page.getByTestId("header-timer");
const chipStop = (page: Page) => chip(page).getByRole("button", { name: "Stop timer" });
const chipElapsed = (page: Page) => page.getByTestId("header-timer-elapsed");
const nav = (page: Page, name: string) => page.getByTestId("sidebar").getByRole("link", { name, exact: true }).click();
const comeBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));
const isStop = (r: Request, id: string) => r.method() === "POST" && new RegExp(`^\\["${id}"(,\\d+)?\\]$`).test(r.postData() ?? "");

async function seedRunning(db: postgres.Sql, workspace: Workspace, description = WORK): Promise<string> {
  const [row] = await db<{ id: string }[]>`insert into time_entries (workspace_id, user_id, description, started_at)
    values (${workspace.id}, ${workspace.userId}, ${description}, date_trunc('second', now()) - interval '1 hour') returning id`;
  return row!.id;
}

const isRunning = async (db: postgres.Sql, id: string) => (await db<{ running: boolean }[]>`select ended_at is null as running from time_entries where id = ${id}`)[0]!.running;

test("a timer started on the tracker shows on Reports, is stopped there, and the report shows the entry", async ({ page, db, workspace }) => {
  await page.goto("/tracker");
  await page.getByLabel("Description").fill(WORK);
  await page.getByRole("button", { name: "Start" }).click();
  await expect(page.getByTestId("timer-bar")).toHaveAttribute("aria-busy", "false");
  await expect(chip(page)).toHaveCount(0);
  await db`update time_entries set started_at = started_at - interval '1 hour' where workspace_id = ${workspace.id}`;

  await nav(page, "Reports");
  await expect(page).toHaveURL(/\/reports/);
  await expect(chipElapsed(page)).toHaveText(/^1:00:\d\d$/);
  await expect(chip(page)).toContainText(WORK);
  await expect(page).toHaveTitle(new RegExp(`^▶ 1:00:\\d\\d · ${WORK}$`));
  await expect(page.getByTestId("summary-total")).toHaveText("0:00:00"); // a running timer is not in the report

  await chipStop(page).click();
  await expect(chip(page)).toHaveCount(0);
  await expect(page.getByTestId("summary-total")).toHaveText(/^1:00:\d\d$/);
  await expect(page).toHaveTitle("Summary report · Hourglass");
});

test("every signed-in page but the tracker has the chip and the elapsed time in the tab title", async ({ page, db, workspace }) => {
  await seedRunning(db, workspace);
  for (const path of PAGES) {
    await page.goto(path);
    await expect(chip(page), path).toContainText(WORK);
    await expect(chipElapsed(page), path).toHaveText(/^1:00:\d\d$/);
    await expect(page, path).toHaveTitle(new RegExp(`^▶ 1:00:\\d\\d · ${WORK}$`));
  }
  await page.goto("/tracker");
  await expect(page.getByTestId("timer-bar")).toHaveAttribute("data-state", "running");
  await expect(chip(page)).toHaveCount(0);
  await expect(page).toHaveTitle(new RegExp(`^▶ 1:00:\\d\\d · ${WORK}$`));
});

test("with no timer there is no chip and no gap; the header follows the server when the tab regains focus", async ({ page, db, workspace }) => {
  await page.goto("/tags");
  await expect(page.getByRole("heading", { level: 1, name: "Tags" })).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect(chip(page)).toHaveCount(0);
  const headerHeight = async () => (await shownBox(page.getByTestId("topbar"))).height;
  expect(await headerHeight()).toBe(56);

  const id = await seedRunning(db, workspace);
  await comeBack(page);
  await expect(chip(page)).toContainText(WORK);
  await expect(page).toHaveTitle(/^▶ 1:00:\d\d · /);
  expect(await headerHeight()).toBe(56);

  await db`update time_entries set ended_at = started_at + interval '1 hour', duration_seconds = 3600 where id = ${id}`;
  await comeBack(page);
  await expect(chip(page)).toHaveCount(0);
  await expect(page).toHaveTitle("Tags · Hourglass");
});

test("the time ticks in the browser without asking the server", async ({ page, db, workspace }) => {
  await seedRunning(db, workspace);
  await page.clock.install();
  await page.goto("/timesheet");
  await expect(chipElapsed(page)).toHaveText(/^1:00:\d\d$/);
  await page.waitForLoadState("networkidle");
  const calls: string[] = [];
  page.on("request", (r) => r.headers()["next-action"] !== undefined && calls.push(r.url()));
  await page.clock.runFor(120_000);
  await expect(chipElapsed(page)).toHaveText(/^1:02:\d\d$/);
  await expect(page).toHaveTitle(/^▶ 1:02:\d\d · /);
  expect(calls).toEqual([]);
});

test("Stop on the calendar and on the timesheet shows the finished entry without a reload", async ({ page, db, workspace }) => {
  const first = await seedRunning(db, workspace);
  await page.goto("/calendar");
  const running = page.locator('[data-testid="calendar-block"][data-running="true"]');
  await expect(running).toHaveCount(1);
  await chipStop(page).click();
  await expect(running).toHaveCount(0);
  await expect(page.getByTestId("calendar-block").filter({ hasText: WORK })).toHaveCount(1);
  expect(await isRunning(db, first)).toBe(false);

  await db`delete from time_entries where workspace_id = ${workspace.id}`;
  await seedRunning(db, workspace);
  await page.goto("/timesheet");
  await expect(chipElapsed(page)).toBeVisible();
  await expect(page.getByTestId("timesheet-total")).toHaveText("0:00:00");
  await chipStop(page).click();
  await expect(page.getByTestId("timesheet-total")).toHaveText(/^1:00:\d\d$/);
});

/** Every aria-live value on the element, its descendants and its ancestors. */
const liveRegions = (el: Locator) =>
  el.evaluate((node) => {
    const all = [node, ...node.querySelectorAll("*")];
    for (let p = node.parentElement; p; p = p.parentElement) all.push(p);
    return all.filter((e) => e.matches('[aria-live]:not([aria-live="off"]), [role="status"], [role="alert"], [role="log"]')).length;
  });

test("Stop is a named button of 24px or more that the keyboard reaches, and the time is not announced", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace);
  await page.goto("/tags");
  const box = await shownBox(chipStop(page));
  expect(box.width).toBeGreaterThanOrEqual(24);
  expect(box.height).toBeGreaterThanOrEqual(24);
  expect(await liveRegions(chip(page))).toBe(0);
  for (let i = 0; i < 12 && !(await chipStop(page).evaluate((el) => el === document.activeElement)); i++) await page.keyboard.press("Tab");
  await expect(chipStop(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(chip(page)).toHaveCount(0);
  expect(await isRunning(db, id)).toBe(false);
});

test("a Stop that does not get through keeps the chip and says so; one already stopped elsewhere says that", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace);
  await page.goto("/tags");
  await page.route("**/tags", (route) => (isStop(route.request(), id) ? route.abort() : route.continue()));
  await chipStop(page).click();
  await expect(page.getByTestId("header-timer-notice")).toContainText("Couldn't reach the server");
  await expect(chip(page)).toContainText(WORK);
  await expect(chipStop(page)).toBeEnabled();
  expect(await isRunning(db, id)).toBe(true);
  expect((await page.context().cookies()).filter((c) => c.name === "hourglass-stopping")).toEqual([]);

  await page.unroute("**/tags");
  await db`update time_entries set ended_at = started_at + interval '1 hour', duration_seconds = 3600 where id = ${id}`;
  await chipStop(page).click();
  await expect(page.getByTestId("header-timer-notice")).toContainText("already stopped");
  await expect(chip(page)).toHaveCount(0);
});

test("a reload right after Stop does not lose the stop", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace);
  await page.goto("/tags");
  let held = false;
  await page.route("**/tags", (route) => {
    if (held || !isStop(route.request(), id)) return route.continue();
    held = true; // never answered: the reload cuts it off
  });
  await chipStop(page).click();
  await expect.poll(() => held).toBe(true);
  await page.reload();
  await expect.poll(() => isRunning(db, id)).toBe(false);
  await expect(chip(page)).toHaveCount(0);
});

/** Whether the focused element, when it is below the timer bar in the page, has any part hidden behind it. */
const focusCovered = (page: Page) =>
  page.evaluate(() => {
    const bar = document.querySelector('[data-testid="timer-bar"]')!;
    const el = document.activeElement!;
    if (bar.contains(el) || !(bar.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) return false;
    return el.getBoundingClientRect().top < bar.getBoundingClientRect().bottom - 1;
  });

for (const viewport of [{ width: 1440, height: 800 }, { width: 375, height: 812 }]) {
  test(`at ${viewport.width}px the timer bar stays in view while the list scrolls and covers no focused entry`, async ({ page, db, workspace }) => {
    await db`insert into time_entries (workspace_id, user_id, description, started_at, ended_at, duration_seconds)
      select ${workspace.id}, ${workspace.userId}, 'Entry ' || n, date_trunc('second', now()) - n * interval '10 minutes', date_trunc('second', now()) - n * interval '10 minutes' + interval '5 minutes', 300
      from generate_series(1, 30) n`;
    await page.setViewportSize(viewport);
    await page.goto("/tracker");
    const bar = page.getByTestId("timer-bar");
    const main = page.getByRole("main");
    await expect(page.getByTestId("entry-row")).toHaveCount(30);
    await expect(bar.getByRole("button", { name: "Start" })).toBeEnabled(); // shown and hydrated, so it can scroll
    await main.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    expect(await main.evaluate((el) => el.scrollTop)).toBeGreaterThan(400);
    const [mainBox, barBox] = [await shownBox(main), await shownBox(bar)];
    expect(barBox.y).toBeGreaterThanOrEqual(mainBox.y - 1);
    expect(barBox.y).toBeLessThanOrEqual(mainBox.y + 1);
    await expect(bar.getByRole("button", { name: "Start" })).toBeInViewport();

    // Focusing a control of the bar itself leaves the list where it is.
    const scrolled = await main.evaluate((el) => el.scrollTop);
    await bar.getByLabel("Description").focus();
    expect(await main.evaluate((el) => el.scrollTop)).toBe(scrolled);

    // Backwards from the last control of the page, up through the rows that have scrolled behind the bar.
    await main.locator("button, input, a[href], [tabindex]:not([tabindex='-1'])").last().focus();
    for (let i = 0; i < 80; i++) {
      await page.keyboard.press("Shift+Tab");
      expect(await focusCovered(page), `after ${i + 1} Shift+Tab: ${await page.evaluate(() => document.activeElement!.outerHTML.slice(0, 120))}`).toBe(false);
    }
  });
}
