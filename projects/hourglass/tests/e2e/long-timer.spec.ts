// CLK-404: the tracker says when a timer has run for 10 hours or more.
import type { Page } from "@playwright/test";
import { formatInTimeZone } from "date-fns-tz";
import type postgres from "postgres";
import { expect, test, type Workspace } from "./fixtures/account";
import { shownBox } from "./helpers";

// The server's clock can't be faked, so the user's zone is picked to make it about noon there: a timer started eleven
// hours ago started today, whatever time of day the run is.
const offset = 12 - new Date().getUTCHours();
const timeZone = offset >= 0 ? `Etc/GMT-${offset}` : `Etc/GMT+${-offset}`;
test.use({ timezoneId: timeZone });

const HOUR = 3_600_000;
const SAYS = "Your timer has been running for more than 10 hours.";
const ago = (ms: number) => new Date(Math.floor((Date.now() - ms) / 1000) * 1000);
const local = (at: Date, pattern: string) => formatInTimeZone(at, timeZone, pattern);

const bar = (page: Page) => page.getByTestId("timer-bar");
const description = (page: Page) => bar(page).getByRole("textbox", { name: "Description" });
const stopButton = (page: Page) => bar(page).getByRole("button", { name: "Stop" });
const notice = (page: Page) => page.getByTestId("long-timer");
const status = (page: Page) => notice(page).getByRole("status");
const details = (page: Page) => page.getByTestId("long-timer-details");
const dismissButton = (page: Page) => notice(page).getByRole("button", { name: "Dismiss" });
const startEditor = (page: Page) => bar(page).getByRole("form", { name: "Edit start time" });
const startInput = (page: Page) => startEditor(page).getByLabel("Start time");

async function seedRunning(db: postgres.Sql, workspace: Workspace, start: Date): Promise<string> {
  const [row] = await db<{ id: string }[]>`insert into time_entries (workspace_id, user_id, description, started_at)
    values (${workspace.id}, ${workspace.userId}, 'Deep work', ${start}) returning id`;
  return row!.id;
}

/** Opens the tracker with a running timer and waits until React answers clicks. */
async function openRunning(page: Page) {
  await page.goto("/tracker");
  await expect(stopButton(page)).toBeEnabled();
}

async function saveStart(page: Page, start: Date) {
  await bar(page).getByTestId("timer-elapsed").click();
  await startInput(page).fill(local(start, "yyyy-MM-dd'T'HH:mm:ss"));
  await startEditor(page).getByRole("button", { name: "Save" }).click();
  await expect(startEditor(page)).toHaveCount(0);
}

test("says nothing under 10 hours; over it, how long and since when in the user's zone and clock", async ({ page, db, workspace }) => {
  await db`update "user" set time_format = '24h' where id = ${workspace.userId}`;
  const id = await seedRunning(db, workspace, ago(9 * HOUR));
  await openRunning(page);
  await expect(status(page)).toHaveText("");
  await expect(details(page)).toHaveCount(0);

  const start = ago(11 * HOUR + 5.5 * 60_000);
  await db`update time_entries set started_at = ${start} where id = ${id}`;
  await page.reload();
  await expect(status(page)).toHaveText(SAYS);
  await expect(details(page)).toHaveText(`Running 11 h 5 min, since ${local(start, "HH:mm")} today. Stop it, or edit its start time.`);
});

test("appears by itself at 10 hours, once, without taking focus or moving the timer bar", async ({ page, db, workspace }) => {
  await page.clock.install();
  await seedRunning(db, workspace, ago(10 * HOUR - 90_000));
  // No read of the timer gets through: the notice needs none to appear. (The server's clock also doesn't move with the
  // faked one, so an answer after the jump would rightly say the timer is not long yet.)
  await page.route("**/tracker", (route) => (route.request().postData() === "[]" ? route.abort() : route.continue()));
  await openRunning(page);
  await expect(status(page)).toHaveText("");
  await description(page).focus();
  const before = await shownBox(bar(page));
  await status(page).evaluate((el) => {
    const said: string[] = [];
    Object.assign(window, { said });
    new MutationObserver(() => said.push(el.textContent ?? "")).observe(el, { subtree: true, childList: true, characterData: true });
  });

  await page.clock.fastForward("02:00");
  await expect(status(page)).toHaveText(SAYS);
  await page.clock.fastForward("03:00");
  await expect(details(page)).toContainText("10 h 3 min");

  expect(await page.evaluate(() => (window as unknown as { said: string[] }).said)).toEqual([SAYS]);
  await expect(description(page)).toBeFocused();
  expect(await shownBox(bar(page))).toEqual(before);
});

test("stays dismissed for that entry after a reload, shows for the next long one, and goes when it stops", async ({ page, db, workspace }) => {
  const first = await seedRunning(db, workspace, ago(11 * HOUR));
  await openRunning(page);
  await dismissButton(page).click();
  await expect(details(page)).toHaveCount(0);

  await page.reload();
  await expect(stopButton(page)).toBeEnabled();
  await expect(details(page)).toHaveCount(0);
  expect(await page.evaluate(() => window.localStorage.getItem("hourglass:long-timer-dismissed"))).toBe(first);

  await stopButton(page).click();
  await expect(bar(page)).toHaveAttribute("aria-busy", "false");
  await seedRunning(db, workspace, ago(12 * HOUR));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(status(page)).toHaveText(SAYS);

  await stopButton(page).click();
  await expect(status(page)).toHaveText("");
  await expect(details(page)).toHaveCount(0);
});

test("follows a start time edited in the timer bar, both ways, without a reload", async ({ page, db, workspace }) => {
  await seedRunning(db, workspace, ago(11 * HOUR));
  await openRunning(page);
  await expect(status(page)).toHaveText(SAYS);

  await saveStart(page, ago(HOUR));
  await expect(status(page)).toHaveText("");

  await saveStart(page, ago(11 * HOUR));
  await expect(status(page)).toHaveText(SAYS);
});

test("the read after a saved start leaves the reopened editor, the typed description and the focus alone", async ({ page, db, workspace }) => {
  await seedRunning(db, workspace, ago(HOUR));
  await openRunning(page);
  let saved = false;
  let held = 0;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  // Holds every read of the timer (a call without arguments) that is sent after the save.
  await page.route("**/tracker", async (route) => {
    const body = route.request().method() === "POST" ? route.request().postData() : null;
    if (body === "[]" && saved) {
      held++;
      await gate;
    } else if (body && body !== "[]") saved = true;
    await route.continue();
  });

  await saveStart(page, ago(11 * HOUR));
  await expect.poll(() => held).toBeGreaterThan(0);
  await description(page).fill("Typed while the read was on its way");
  await bar(page).getByTestId("timer-elapsed").click();
  const typed = local(ago(2 * HOUR), "yyyy-MM-dd'T'HH:mm:ss");
  await startInput(page).fill(typed);
  release();

  await expect(status(page)).toHaveText(SAYS); // the read has answered
  await expect(startEditor(page)).toBeVisible();
  await expect(startInput(page)).toHaveValue(typed);
  await expect(startInput(page)).toBeFocused();
  await expect(description(page)).toHaveValue("Typed while the read was on its way");
});

for (const width of [375, 320]) {
  test(`fits ${width} px without a sideways scroll`, async ({ page, db, workspace }) => {
    await seedRunning(db, workspace, ago(11 * HOUR));
    await page.setViewportSize({ width, height: 812 });
    await openRunning(page);
    await expect(status(page)).toHaveText(SAYS);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    const button = await shownBox(dismissButton(page));
    expect(button.x + button.width).toBeLessThanOrEqual(width);
    expect(button.width).toBeGreaterThanOrEqual(24);
  });
}
