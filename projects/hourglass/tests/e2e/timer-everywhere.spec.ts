// CLK-300: a running timer is visible, and stoppable, on every page.
import type { Locator, Page, Route } from "@playwright/test";
import { formatInTimeZone } from "date-fns-tz";
import type postgres from "postgres";
import { expect, test, type Workspace } from "./fixtures/account";
import { calendarOpened, isStopOf, shownBox, STOP_ROUTE } from "./helpers";

// The server's clock can't be faked, so the user's zone is picked to make it about noon there: a timer started an hour
// ago is on today whatever time of day the run is.
const offset = 12 - new Date().getUTCHours();
const timeZone = offset >= 0 ? `Etc/GMT-${offset}` : `Etc/GMT+${-offset}`;
test.use({ timezoneId: timeZone });

const WORK = "Writing the proposal";
const PAGES = ["/timesheet", "/calendar", "/reports/summary", "/reports/detailed", "/reports/weekly", "/projects", "/clients", "/tags", "/team", "/settings", "/profile"];

const chip = (page: Page) => page.getByTestId("header-timer");
const chipStop = (page: Page) => chip(page).getByRole("button", { name: "Stop timer" });
const chipElapsed = (page: Page) => page.getByTestId("header-timer-elapsed");
const nav = (page: Page, name: string) => page.getByTestId("sidebar").getByRole("link", { name, exact: true }).click();
const comeBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));
const stopCookies = async (page: Page) => (await page.context().cookies()).filter((c) => c.name === "hourglass-stopping");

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
  // The header can be there before the page is shown: a Stop then leaves the total in the DOM twice for a moment.
  await expect(page.getByRole("table", { name: "Timesheet" })).toBeVisible();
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
  await page.route(STOP_ROUTE, (route) => (isStopOf(route.request(), id) ? route.abort() : route.continue()));
  await chipStop(page).click();
  await expect(page.getByTestId("header-timer-notice")).toContainText("No answer from the server");
  await expect(chip(page)).toContainText(WORK);
  await expect(chipStop(page)).toBeEnabled();
  expect(await isRunning(db, id)).toBe(true);
  expect(await stopCookies(page)).toEqual([]);

  await page.unroute(STOP_ROUTE);
  await db`update time_entries set ended_at = started_at + interval '1 hour', duration_seconds = 3600 where id = ${id}`;
  await chipStop(page).click();
  await expect(page.getByTestId("header-timer-notice")).toContainText("already stopped");
  await expect(chip(page)).toHaveCount(0);
});

test("a reload right after Stop does not lose the stop", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace);
  await page.goto("/tags");
  let held = false;
  await page.route(STOP_ROUTE, (route) => {
    if (held || !isStopOf(route.request(), id)) return route.continue();
    held = true; // never answered: the reload cuts it off
  });
  await chipStop(page).click();
  await expect.poll(() => held).toBe(true);
  await page.reload();
  await expect.poll(() => isRunning(db, id)).toBe(false);
  await expect(chip(page)).toHaveCount(0);
});

/** The press has settled without an answer: the page says so, whatever it says. */
const settledUnanswered = (page: Page) => expect(page.getByTestId("header-timer-notice")).toBeVisible();
const abortPosts = (route: Route) => (route.request().method() === "POST" ? route.abort() : route.continue());

/** A timer that was told to stop by nobody since: shown running with a Stop that works, and running in the database. */
async function expectStillRunning(page: Page, db: postgres.Sql, id: string) {
  await expect(chipStop(page)).toBeEnabled();
  await expect(chip(page)).toContainText(WORK);
  expect(await isRunning(db, id)).toBe(true);
}

test("a Stop with the network off says the timer still runs, frees Stop, and a reload does not send it", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace);
  await page.goto("/tags");
  await expect(chipStop(page)).toBeEnabled();
  await page.context().setOffline(true);
  await chipStop(page).click();
  await expect(page.getByTestId("header-timer-notice")).toContainText("your timer may still be running");
  await expect(chipStop(page)).toBeEnabled();
  expect(await stopCookies(page)).toEqual([]);

  await page.context().setOffline(false);
  let stops = 0;
  page.on("request", (r) => void (isStopOf(r, id) && stops++));
  await page.reload();
  await expectStillRunning(page, db, id);
  expect(stops).toBe(0);
});

for (const then of ["reloads", "opens the tracker"] as const) {
  test(`a Stop with no answer in one tab is not sent when another tab ${then}`, async ({ page, db, workspace }) => {
    const id = await seedRunning(db, workspace);
    const other = await page.context().newPage();
    await other.goto("/tags");
    await expect(chipStop(other)).toBeEnabled();
    await page.goto("/tags");
    await page.context().setOffline(true);
    await chipStop(page).click();
    await settledUnanswered(page);
    // In the background: the pressing tab reads nothing when the network is back.
    await page.evaluate(() => Object.defineProperty(document, "visibilityState", { get: () => "hidden" }));
    await other.bringToFront();
    await page.context().setOffline(false);
    await comeBack(other);

    if (then === "reloads") {
      await other.reload();
      await expectStillRunning(other, db, id);
    } else {
      await nav(other, "Time tracker");
      await expect(other.getByTestId("timer-bar")).toHaveAttribute("data-state", "running");
      await expect(other.getByTestId("timer-bar")).toHaveAttribute("aria-busy", "false");
      expect(await isRunning(db, id)).toBe(true);
    }
  });
}

test("a Stop with no answer is not sent after a visit to the tracker and a reload", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace);
  await page.goto("/tags");
  await page.route("**/{tags,tracker,tracker/stop}", abortPosts);
  await chipStop(page).click();
  await settledUnanswered(page);
  await nav(page, "Time tracker");
  await expect(page).toHaveURL(/\/tracker/);
  await nav(page, "Tags");
  await expect(page).toHaveURL(/\/tags/);
  await page.unroute("**/{tags,tracker,tracker/stop}");
  await comeBack(page);
  await expect(chip(page)).toContainText(WORK);
  await page.reload();
  await expectStillRunning(page, db, id);
});

test("a tracker Stop with no answer is not sent when another tab reloads", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace);
  const other = await page.context().newPage();
  await other.goto("/tags");
  await expect(chipStop(other)).toBeEnabled();
  await page.goto("/tracker");
  await page.context().setOffline(true);
  await page.getByTestId("timer-bar").getByRole("button", { name: "Stop" }).click();
  await expect(page.getByTestId("timer-toast")).toContainText("No answer from the server");
  await expect(page.getByTestId("timer-bar")).toHaveAttribute("data-state", "running");
  expect(await stopCookies(page)).toEqual([]);
  await page.context().setOffline(false);
  await other.reload();
  await expectStillRunning(other, db, id);
});

// Back renders the tracker from what the router kept, which still names the press.
test("a Stop sent again after a reload that got no answer is not sent by Back to the tracker", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace);
  let sent = 0;
  await page.goto("/tracker");
  await page.route(STOP_ROUTE, (route) => {
    if (!isStopOf(route.request(), id)) return route.continue();
    sent++;
    // The first dies with the page, the second is lost, any later one would get through.
    return sent === 1 ? undefined : sent === 2 ? route.abort() : route.continue();
  });
  const bar = page.getByTestId("timer-bar");
  await bar.getByRole("button", { name: "Stop" }).click();
  await expect.poll(() => sent).toBe(1);
  await page.reload();
  await expect(page.getByTestId("timer-toast")).toContainText("No answer from the server");
  await expect(bar).toHaveAttribute("data-state", "running");

  await nav(page, "Tags");
  await expect(page).toHaveURL(/\/tags/);
  await page.goBack();
  await expect(page).toHaveURL(/\/tracker/);
  await expect(bar).toHaveAttribute("data-state", "running");
  await expect(bar).toHaveAttribute("aria-busy", "false");
  expect(sent).toBe(2);
  expect(await isRunning(db, id)).toBe(true);
});

test("renaming or re-timing the running timer on the calendar shows in the chip and the tab title at once", async ({ page, db, workspace }) => {
  await seedRunning(db, workspace);
  await page.goto("/calendar");
  await calendarOpened(page);
  await expect(chipElapsed(page)).toHaveText(/^1:00:\d\d$/);
  await page.locator('[data-testid="calendar-block"][data-running="true"]').click();
  const dialog = page.getByRole("dialog", { name: "Edit entry" });

  await dialog.getByTitle("Edit description").click();
  await page.getByLabel("Edit description").fill("Reviewing the draft");
  await page.keyboard.press("Enter");
  await expect(chip(page)).toContainText("Reviewing the draft");
  await expect(page).toHaveTitle(/^▶ 1:00:\d\d · Reviewing the draft$/);

  await dialog.getByTitle("Edit start time").click();
  const input = dialog.getByLabel("Start time", { exact: true });
  await input.fill(formatInTimeZone(new Date(Date.now() - 2 * 3_600_000), timeZone, "yyyy-MM-dd'T'HH:mm:ss"));
  await input.press("Enter");
  await expect(chipElapsed(page)).toHaveText(/^2:00:\d\d$/);
  await expect(page).toHaveTitle(/^▶ 2:00:\d\d · Reviewing the draft$/);
});

const LONG_NAME = "Northwind Consulting and Research Partners International Holdings Group, Ltd. EU"; // 80 characters

for (const others of [0, 1]) {
  // With a second workspace the name is a menu button.
  test(`from 768px a long workspace name leaves Stop in reach, ${others ? "in the switcher" : "as plain text"}`, async ({ page, db, workspace }) => {
    await db`delete from workspace_members where user_id = ${workspace.userId} and workspace_id <> ${workspace.id}`;
    for (let i = 0; i < others; i++) {
      const [other] = await db<{ id: string }[]>`insert into workspaces (name) values (${"Second workspace"}) returning id`;
      await db`insert into workspace_members (workspace_id, user_id, role) values (${other!.id}, ${workspace.userId}, 'owner')`;
    }
    await db`update workspaces set name = ${LONG_NAME} where id = ${workspace.id}`;
    const id = await seedRunning(db, workspace, "QA");

    // A short description leaves the chip the least to give, a long one asks for the most.
    for (const description of ["QA", "A long description of the work, long enough to be cut short in any header"]) {
      await db`update time_entries set description = ${description} where id = ${id}`;
      for (const width of [768, 800, 900]) {
        const at = `${width}px, ${description.slice(0, 6)}`;
        await page.setViewportSize({ width, height: 800 });
        await page.goto("/tags");
        const box = await shownBox(chipStop(page));
        const hit = await chipStop(page).evaluate((el, [x, y]) => el.contains(document.elementFromPoint(x!, y!)), [box.x + box.width / 2, box.y + box.height / 2]);
        expect(hit, at).toBe(true);
        expect(box.x + box.width, at).toBeLessThanOrEqual((await shownBox(page.getByRole("button", { name: "Theme" }))).x);
        await expect(chipElapsed(page), at).toBeInViewport({ ratio: 1 });
        expect((await shownBox(page.getByTestId("workspace-name"))).width, at).toBeGreaterThan(40);
        expect(await page.evaluate(() => document.documentElement.scrollWidth), at).toBeLessThanOrEqual(width);
      }
    }
    if (others) {
      await page.getByTestId("workspace-switcher").locator("summary").click();
      await expect(page.getByRole("menuitem", { name: "Second workspace" })).toBeInViewport({ ratio: 1 });
    }
  });
}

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
