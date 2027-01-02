import type { Page } from "@playwright/test";
import { formatInTimeZone } from "date-fns-tz";
import type postgres from "postgres";
import { expect, test, type Workspace } from "./fixtures/account";
import { calendarOpened, shownBox } from "./helpers";

// CLK-229: the running block opens the edit dialog, with Stop and "Open in tracker".
// The server's clock can't be faked, so the user's zone is picked to make it about noon there: a timer started a few
// hours ago is on today's column whatever time of day the run is.
const offset = 12 - new Date().getUTCHours();
const timeZone = offset >= 0 ? `Etc/GMT-${offset}` : `Etc/GMT+${-offset}`;
test.use({ timezoneId: timeZone });

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Math.floor((Date.now() - hours * HOUR) / 60_000) * 60_000);

type Row = { description: string; billable: boolean; started_at: Date; ended_at: Date | null };

async function seedRunning(db: postgres.Sql, workspace: Workspace, description: string, start: Date): Promise<string> {
  const [row] = await db<{ id: string }[]>`insert into time_entries (workspace_id, user_id, description, started_at)
    values (${workspace.id}, ${workspace.userId}, ${description}, ${start}) returning id`;
  return row!.id;
}

async function seedFinished(db: postgres.Sql, workspace: Workspace, description: string, start: Date, seconds: number) {
  await db`insert into time_entries (workspace_id, user_id, description, started_at, ended_at, duration_seconds)
    values (${workspace.id}, ${workspace.userId}, ${description}, ${start}, ${new Date(start.getTime() + seconds * 1000)}, ${seconds})`;
}

const stored = async (db: postgres.Sql, id: string) => (await db<Row[]>`select description, billable, started_at, ended_at from time_entries where id = ${id}`)[0];

const running = (page: Page) => page.locator('[data-testid="calendar-block"][data-running="true"]');
const dialog = (page: Page) => page.getByRole("dialog", { name: "Edit entry" });

async function openRunning(page: Page) {
  await page.goto("/calendar");
  await calendarOpened(page);
  await running(page).click();
  await expect(dialog(page)).toBeVisible();
  return dialog(page);
}

test("Enter on the focused running block opens the editor: no end time; Delete, Stop timer and the tracker link", async ({ page, db, workspace }) => {
  await seedRunning(db, workspace, "Deep work", ago(2));
  await page.goto("/calendar");
  await calendarOpened(page);
  await expect(running(page)).toHaveAccessibleName(/^Running timer: Deep work, .+ – now\. Edit$/);
  await running(page).focus();
  await page.keyboard.press("Enter");
  const box = dialog(page);
  await expect(box).toBeVisible();
  await expect(box.getByTitle("Edit description")).toContainText("Deep work");
  await expect(box.getByTestId("project-picker")).toBeVisible();
  await expect(box.getByTestId("tag-picker")).toBeVisible();
  await expect(box.getByRole("button", { name: "Billable" })).toBeVisible();
  await expect(box.getByTitle("Edit start time")).toHaveText(/\d:\d\d [AP]M – now$/);
  await expect(box.getByTitle("Edit start, end and date")).toHaveCount(0);
  await expect(box.getByTitle("Edit duration")).toHaveCount(0);
  await expect(box.getByRole("button", { name: "Delete" })).toBeVisible();
  await expect(box.getByRole("button", { name: "Stop timer" })).toBeVisible();
  await expect(box.getByRole("link", { name: "Open in tracker" })).toHaveAttribute("href", "/tracker");
});

test("edit the description and billable mark, then stop: the dialog closes and the block has a fixed end", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace, "Before", ago(2));
  const box = await openRunning(page);
  await box.getByTitle("Edit description").click();
  await page.getByLabel("Edit description").fill("After");
  await page.keyboard.press("Enter");
  await expect(running(page)).toContainText("After");
  await expect.poll(async () => (await stored(db, id))?.description).toBe("After");
  await box.getByRole("button", { name: "Billable" }).click();
  await expect.poll(async () => stored(db, id)).toMatchObject({ description: "After", billable: true, ended_at: null });

  await box.getByRole("button", { name: "Stop timer" }).click();
  await expect(box).toBeHidden();
  await expect(running(page)).toHaveCount(0);
  const block = page.getByTestId("calendar-block").filter({ hasText: "After" });
  await expect(block).toHaveAccessibleName(/^After, 2:0\d:\d\d, .+ [AP]M – .+ [AP]M$/);
  await expect.poll(async () => (await stored(db, id))?.ended_at).not.toBeNull();
  await block.click();
  await expect(dialog(page).getByTitle("Edit start, end and date")).toBeVisible();
  await expect(dialog(page).getByRole("button", { name: "Stop timer" })).toHaveCount(0);
});

test("moving the start over another entry asks first; Escape keeps the dialog; a yes saves it", async ({ page, db, workspace }) => {
  await seedFinished(db, workspace, "Earlier", ago(4), 3600);
  const start = ago(2);
  const id = await seedRunning(db, workspace, "Running now", start);
  const box = await openRunning(page);
  await box.getByTitle("Edit start time").click();
  const moved = ago(3.5);
  const input = box.getByLabel("Start time", { exact: true });
  await input.fill(formatInTimeZone(moved, timeZone, "yyyy-MM-dd'T'HH:mm:ss"));
  await input.press("Enter");
  const ask = box.getByTestId("entry-confirm");
  await expect(ask).toContainText("Overlaps 1 entry");
  await expect(ask).toContainText("Earlier");
  expect((await stored(db, id))!.started_at).toEqual(start);

  await page.keyboard.press("Escape");
  await expect(ask).toHaveCount(0);
  await expect(box).toBeVisible();
  await input.press("Enter");
  await ask.getByRole("button", { name: "Save anyway" }).click();
  await expect(input).toHaveCount(0);
  await expect(box.getByTitle("Edit start time")).toHaveText(`${formatInTimeZone(moved, timeZone, "h:mm a")} – now`);
  await expect.poll(async () => (await stored(db, id))!.started_at).toEqual(moved);
  await expect(running(page)).toHaveAttribute("aria-label", new RegExp(`${formatInTimeZone(moved, timeZone, "h:mm a")} – now`));
});

test("a start in the future is refused and Escape closes only the start editor", async ({ page, db, workspace }) => {
  await seedRunning(db, workspace, "Running now", ago(2));
  const box = await openRunning(page);
  await box.getByTitle("Edit start time").click();
  const input = box.getByLabel("Start time", { exact: true });
  await input.fill(formatInTimeZone(ago(-1), timeZone, "yyyy-MM-dd'T'HH:mm:ss"));
  await input.press("Enter");
  await expect(box.getByRole("alert")).toHaveText("A running timer can't start in the future.");
  await input.press("Escape");
  await expect(input).toHaveCount(0);
  await expect(box).toBeVisible();
});

test("Delete removes the running timer and Undo brings it back still running", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace, "Oops", ago(2));
  const box = await openRunning(page);
  await box.getByRole("button", { name: "Delete" }).click();
  await expect(box).toBeHidden();
  await expect(running(page)).toHaveCount(0);
  await expect.poll(async () => stored(db, id)).toBeUndefined();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(running(page)).toContainText("Oops");
  await expect.poll(async () => (await stored(db, id))?.ended_at).toBeNull();
});

test("a timer stopped somewhere else: Stop says so and the dialog shows the finished entry", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace, "Elsewhere", ago(2));
  const box = await openRunning(page);
  // From its own start: `ago` rounds to the minute, and a second call can fall in the next one.
  await db`update time_entries set ended_at = started_at + interval '1 hour', duration_seconds = 3600 where id = ${id}`;
  await box.getByRole("button", { name: "Stop timer" }).click();
  await expect(page.getByText("This timer was already stopped, maybe in another tab.")).toBeVisible();
  await expect(box.getByTitle("Edit start, end and date")).toBeVisible();
  await expect(running(page)).toHaveCount(0);
});

test("Open in tracker goes to the tracker, where the timer is running", async ({ page, db, workspace }) => {
  await seedRunning(db, workspace, "Follow me", ago(2));
  const box = await openRunning(page);
  await box.getByRole("link", { name: "Open in tracker" }).click();
  await expect(page).toHaveURL(/\/tracker$/);
  await expect(page.getByTestId("timer-bar")).toHaveAttribute("data-state", "running");
});

/** The running block's elapsed time in seconds, read from its name (", 2:00:05,"). */
async function elapsed(page: Page): Promise<number> {
  const [, h, m, sec] = /, (\d+):(\d\d):(\d\d),/.exec((await running(page).getAttribute("aria-label"))!)!;
  return Number(h) * 3600 + Number(m) * 60 + Number(sec);
}

// The router restores a cached page on Back, with the render time it had then: nothing may take that for "now".
test("after Back, a start inside the time spent away is saved", async ({ page, db, workspace }) => {
  const id = await seedRunning(db, workspace, "Away and back", ago(2));
  await page.goto("/calendar");
  const left = await elapsed(page);
  await page.getByRole("link", { name: "Time tracker" }).click();
  await expect(page).toHaveURL(/\/tracker$/);
  // The restored page has to be older than the start picked below. Only a lower bound: more load just makes it older.
  // eslint-disable-next-line no-restricted-properties -- the cached page must be really 5 s old; load only makes it older
  await page.waitForTimeout(5000);
  await page.goBack();
  // The elapsed time counts the seconds spent away at once, not at the next 30 s tick.
  await expect.poll(() => elapsed(page)).toBeGreaterThanOrEqual(left + 5);
  await running(page).click();
  const box = dialog(page);
  await box.getByTitle("Edit start time").click();
  const recent = new Date(Math.floor((Date.now() - 2000) / 1000) * 1000);
  const input = box.getByLabel("Start time", { exact: true });
  await input.fill(formatInTimeZone(recent, timeZone, "yyyy-MM-dd'T'HH:mm:ss"));
  await input.press("Enter");
  await expect(input).toHaveCount(0);
  await expect.poll(async () => (await stored(db, id))!.started_at).toEqual(recent);
});

test("a running block under 24 minutes is drawn over the now line, with its pulsing edge inside the fill", async ({ page, db, workspace }) => {
  await seedRunning(db, workspace, "Just started", ago(1 / 6));
  await page.goto("/calendar");
  await calendarOpened(page);
  const block = await shownBox(running(page));
  const edge = await shownBox(running(page).getByTestId("calendar-running-edge"));
  expect(edge.x - block.x).toBeGreaterThanOrEqual(4);
  expect(block.y + block.height - (edge.y + edge.height)).toBeGreaterThanOrEqual(2);
  const zIndex = (el: Element) => Number(getComputedStyle(el).zIndex) || 0;
  const lineZ = await page.getByTestId("calendar-now-line").evaluate(zIndex);
  expect(await running(page).locator("..").evaluate(zIndex)).toBeGreaterThan(lineZ);
});

test("on a phone a timer of 33 minutes shows no sliced line: its block is too low for a second one", async ({ page, db, workspace }) => {
  await seedRunning(db, workspace, "Half an hour in", ago(33 / 60));
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/calendar");
  await calendarOpened(page);
  const block = await shownBox(running(page));
  expect(block.height).toBeLessThan(36);
  const bottoms = await running(page).locator("span").evaluateAll((spans) => spans.filter((s) => s.textContent && s.clientWidth !== 1).map((s) => s.getBoundingClientRect().bottom));
  expect(bottoms.length).toBeGreaterThan(0);
  expect(Math.max(...bottoms)).toBeLessThanOrEqual(block.y + block.height);
});

test("the running block and its dialog follow the user's time format", async ({ page, db, workspace }) => {
  await db`update "user" set time_format = '24h' where id = ${workspace.userId}`;
  const start = ago(2);
  await seedRunning(db, workspace, "Clock style", start);
  await page.goto("/calendar");
  await calendarOpened(page);
  const range = `${formatInTimeZone(start, timeZone, "HH:mm")} – now`;
  await expect(running(page)).toHaveAttribute("aria-label", new RegExp(`, ${range}\\. Edit$`));
  await running(page).click();
  await expect(dialog(page).getByTitle("Edit start time")).toHaveText(range);
});
