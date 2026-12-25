import type { Locator, Page } from "@playwright/test";
import type postgres from "postgres";
import { addDays, localDate, startOfLocalDay, startOfWeekDate } from "../../src/lib/time";
import { expect, SIGNED_OUT, test, type Workspace } from "./fixtures/account";
import { calendarOpened, dateField, shownBox as box, typeDates } from "./helpers";

// CLK-26: the calendar's week and day view. Most tests look at a fixed past week (Mon 2026-03-09 to Sun 2026-03-15,
// after the spring-forward change) so the picture never moves; the tests that need "now" use the real clock.
const timeZone = "America/New_York";
test.use({ timezoneId: timeZone });

const WEEK = "/calendar?view=week&date=2026-03-11";
const MON = "2026-03-09";
const at = (date: string, hour: number, minute = 0) => new Date(startOfLocalDay(date, timeZone).getTime() + (hour * 60 + minute) * 60_000);

type Seed = { description: string; start: Date; seconds: number | null; project?: string; billable?: boolean };

async function seed(db: postgres.Sql, workspace: Workspace, entries: Seed[]) {
  const rows = entries.map((e) => ({
    workspace_id: workspace.id,
    user_id: workspace.userId,
    description: e.description,
    billable: e.billable ?? false,
    project_id: e.project ?? null,
    started_at: e.start,
    ended_at: e.seconds === null ? null : new Date(e.start.getTime() + e.seconds * 1000),
    duration_seconds: e.seconds,
  }));
  await db`insert into time_entries ${db(rows)}`;
}

async function project(db: postgres.Sql, workspace: Workspace, name: string, color: string, client = "Acme Co"): Promise<string> {
  const [c] = await db<{ id: string }[]>`insert into clients (workspace_id, name) values (${workspace.id}, ${client}) returning id`;
  const [p] = await db<{ id: string }[]>`insert into projects (workspace_id, client_id, name, color) values (${workspace.id}, ${c!.id}, ${name}, ${color}) returning id`;
  return p!.id;
}

const column = (page: Page, date: string): Locator => page.locator(`[data-testid="calendar-day-column"][data-date="${date}"]`);
const header = (page: Page, date: string): Locator => page.locator(`[data-testid="calendar-day-header"][data-date="${date}"]`);
const block = (page: Page, text: string): Locator => page.getByTestId("calendar-block").filter({ hasText: text });

test("a signed-in user reaches the Calendar from the sidebar: a week grid, no placeholder", async ({ page }) => {
  await page.goto("/tracker");
  await page.getByRole("link", { name: "Calendar" }).click();
  await expect(page).toHaveURL(/\/calendar$/);
  await expect(page).toHaveTitle("Calendar · Hourglass");
  await expect(page.getByRole("heading", { level: 1, name: "Calendar" })).toBeVisible();
  await expect(page.getByTestId("calendar-day-column")).toHaveCount(7);
  await expect(page.getByText("Your time entries will appear here by day and week.")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Calendar" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("topbar")).toContainText("Hourglass");
});

test("signed out, /calendar goes to the login page and keeps the way back", async ({ browser }) => {
  const signedOut = await browser.newContext(SIGNED_OUT);
  const page = await signedOut.newPage();
  await page.goto("/calendar");
  await expect(page).toHaveURL(/\/login\?next=%2Fcalendar$/);
  await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Calendar" })).toHaveCount(0);
  await signedOut.close();
});

test("the week grid starts on the user's week start, runs from 00:00 to 24:00 and opens scrolled to 07:00", async ({ page }) => {
  await page.goto(WEEK);
  const dates = await page.getByTestId("calendar-day-column").evaluateAll((els) => els.map((e) => e.getAttribute("data-date")));
  expect(dates).toEqual(["2026-03-09", "2026-03-10", "2026-03-11", "2026-03-12", "2026-03-13", "2026-03-14", "2026-03-15"]);
  await expect(page.getByTestId("calendar-hour-label")).toHaveCount(25);
  await expect(page.getByTestId("calendar-hour-label").first()).toHaveText("12 AM");
  await expect(page.getByTestId("calendar-hour-label").last()).toHaveText("12 AM");
  const scroller = page.getByTestId("calendar-scroll");
  await expect.poll(async () => scroller.evaluate((el) => el.scrollTop)).toBe(420);
  await expect(page.getByTestId("calendar-empty")).toHaveText("No time tracked this week. Track time");
});

test("entries are blocks in the right day column, placed by their start and end and colored by project", async ({ page, db, workspace }) => {
  const site = await project(db, workspace, "Website redesign", "#2563eb");
  await seed(db, workspace, [
    { description: "Wireframes", start: at(MON, 9), seconds: 5400, project: site, billable: true },
    { description: "Admin", start: at("2026-03-10", 14), seconds: 3600 },
  ]);
  await page.goto(WEEK);
  await calendarOpened(page);

  const wire = block(page, "Wireframes");
  await expect(column(page, MON).getByTestId("calendar-block")).toHaveCount(1);
  await expect(column(page, MON).getByTestId("calendar-block")).toContainText("Website redesign");
  await expect(wire).toContainText("1:30:00");
  await expect(wire).toHaveCSS("background-color", "rgb(37, 99, 235)");
  const col = await box(column(page, MON));
  const w = await box(wire);
  expect(w.y - col.y).toBeCloseTo(540, 0);
  expect(w.height).toBeCloseTo(90, 0);

  const admin = block(page, "Admin");
  await expect(column(page, "2026-03-10").getByTestId("calendar-block")).toHaveCount(1);
  await expect(admin).toContainText("1:00:00");
  await expect(admin).not.toHaveCSS("background-color", "rgb(37, 99, 235)");
  await expect(page.getByTestId("calendar-empty")).toHaveCount(0);
});

test("a tall block lets a long description wrap over several lines instead of cutting it to one", async ({ page, db, workspace }) => {
  await seed(db, workspace, [
    { description: "Quarterly planning workshop with the whole design and engineering team", start: at(MON, 9), seconds: 7200 },
    { description: "Short slot with a long description that cannot fit", start: at("2026-03-10", 9), seconds: 1800 },
  ]);
  await page.goto(WEEK);
  await calendarOpened(page);
  const tall = block(page, "Quarterly planning").locator("span").first();
  expect((await box(tall)).height).toBeGreaterThan(32);
  expect((await box(tall)).height).toBeLessThanOrEqual(120 - 4 - 16);
  const short = block(page, "Short slot").locator("span").first();
  expect((await box(short)).height).toBeLessThanOrEqual(16);
});

test("overlapping entries sit side by side and share the column's width", async ({ page, db, workspace }) => {
  await seed(db, workspace, [
    { description: "Alpha", start: at("2026-03-11", 9), seconds: 3600 },
    { description: "Bravo", start: at("2026-03-11", 9, 30), seconds: 3600 },
    { description: "Charlie", start: at("2026-03-11", 13), seconds: 3600 },
  ]);
  await page.goto(WEEK);
  await calendarOpened(page);
  const [a, b, c] = await Promise.all(["Alpha", "Bravo", "Charlie"].map((t) => box(block(page, t))));
  const col = await box(column(page, "2026-03-11"));
  expect(a!.x + a!.width).toBeLessThanOrEqual(b!.x + 1);
  expect(a!.width).toBeCloseTo(b!.width, 0);
  expect(a!.width).toBeLessThan(col.width * 0.6);
  expect(c!.width).toBeGreaterThan(col.width * 0.8);
});

test("an entry across midnight is drawn on both days with its duration written once", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Late deploy", start: at("2026-03-12", 22), seconds: 3 * 3600 }]);
  await page.goto(WEEK);
  await calendarOpened(page);
  const thu = column(page, "2026-03-12").getByTestId("calendar-block");
  const fri = column(page, "2026-03-13").getByTestId("calendar-block");
  await expect(thu).toHaveCount(1);
  await expect(fri).toHaveCount(1);
  await expect(thu).toContainText("Late deploy");
  await expect(fri).toContainText("Late deploy");
  await expect(page.getByTestId("calendar-block").filter({ hasText: "3:00:00" })).toHaveCount(1);
  await expect(thu).toContainText("3:00:00");
  const col = await box(column(page, "2026-03-12"));
  const t = await box(thu);
  expect(t.y - col.y).toBeCloseTo(1320, 0);
  expect(t.y + t.height - col.y).toBeCloseTo(1440, 0);
  await expect(header(page, "2026-03-12").getByTestId("calendar-day-total")).toHaveText("3:00:00");
  await expect(header(page, "2026-03-13").getByTestId("calendar-day-total")).toHaveText("0:00:00");
});

test("day headers show the date and the day total, and the total equals the tracker's", async ({ page, db, workspace }) => {
  const now = new Date();
  const today = localDate(now, timeZone);
  const weekStart = startOfWeekDate(today, 1);
  // The server's clock can't be faked: put the entries on this week's Monday and Tuesday, whichever day today is.
  await seed(db, workspace, [
    { description: "One", start: at(weekStart, 9), seconds: 3600 },
    { description: "Two", start: at(weekStart, 11), seconds: 1805 },
    { description: "Three", start: at(addDays(weekStart, 1), 9), seconds: 600 },
  ]);
  await page.goto("/calendar");
  const monHeader = header(page, weekStart);
  await expect(monHeader).toContainText(new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "UTC" }).format(new Date(`${weekStart}T12:00:00Z`)));
  const monTotal = await monHeader.getByTestId("calendar-day-total").innerText();
  const tueTotal = await header(page, addDays(weekStart, 1)).getByTestId("calendar-day-total").innerText();
  expect(monTotal).toBe("1:30:05");
  expect(tueTotal).toBe("0:10:00");

  await page.goto("/tracker");
  const days = page.getByTestId("entry-day");
  const totals = await days.evaluateAll((els) => els.map((e) => e.querySelector('[data-testid="day-total"]')?.textContent));
  expect(totals).toContain(monTotal);
  expect(totals).toContain(tueTotal);
});

test("the running timer is drawn up to now with a static edge, and a now line marks the time", async ({ page, db, workspace }) => {
  const midnight = startOfLocalDay(localDate(new Date(), timeZone), timeZone).getTime();
  await seed(db, workspace, [{ description: "Running right now", start: new Date(Math.max(Date.now() - 20 * 60_000, midnight)), seconds: null }]);
  await page.goto("/calendar");
  await calendarOpened(page);
  const running = page.locator('[data-testid="calendar-block"][data-running="true"]');
  await expect(running).toHaveCount(1);
  await expect(running).toContainText("Running right now");
  await expect(running.getByTestId("calendar-running-edge")).toBeVisible();
  // CLK-242 brief 8: "No pulsing."
  await expect(running.getByTestId("calendar-running-edge")).toHaveCSS("animation-name", "none");
  const now = page.getByTestId("calendar-now-line");
  await expect(now).toHaveCount(1);
  const col = await box(column(page, localDate(new Date(), timeZone)));
  const line = await box(now);
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hour: "numeric", minute: "numeric", hourCycle: "h23" }).formatToParts(new Date());
  const minutes = Number(parts.find((p) => p.type === "hour")!.value) * 60 + Number(parts.find((p) => p.type === "minute")!.value);
  expect(Math.abs(line.y - col.y - minutes)).toBeLessThan(3);
});

test("Previous, Next, Today and the Day/Week toggle move through time", async ({ page }) => {
  await page.goto(WEEK);
  await expect(page.getByTestId("calendar-range")).toHaveText("Mar 9 – 15, 2026");
  for (const name of ["Previous week", "Next week"]) {
    await expect(page.getByRole("link", { name })).not.toHaveCSS("border-top-color", "rgba(0, 0, 0, 0)");
  }
  await page.getByRole("link", { name: "Next week" }).click();
  await expect(page).toHaveURL(/date=2026-03-18/);
  await expect(page.getByTestId("calendar-range")).toHaveText("Mar 16 – 22, 2026");
  await page.getByRole("link", { name: "Previous week" }).click();
  await expect(page.getByTestId("calendar-range")).toHaveText("Mar 9 – 15, 2026");
  await page.getByRole("link", { name: "Previous week" }).click();
  await expect(page.getByTestId("calendar-range")).toHaveText("Mar 2 – 8, 2026");

  await page.getByRole("link", { name: "Day", exact: true }).click();
  await expect(page).toHaveURL(/view=day/);
  await expect(page.getByTestId("calendar-day-column")).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Day", exact: true })).toHaveAttribute("aria-current", "page");
  const first = await page.getByTestId("calendar-range").innerText();
  await page.getByRole("link", { name: "Next day" }).click();
  await expect(page.getByTestId("calendar-range")).not.toHaveText(first);

  await dateField(page).click();
  await page.getByRole("dialog").getByRole("button", { name: "Today" }).click();
  await expect(page).toHaveURL(/\/calendar\?view=day$/);
  await expect(page.getByTestId("calendar-day-column")).toHaveAttribute("data-date", localDate(new Date(), timeZone));
  await page.getByRole("link", { name: "Week", exact: true }).click();
  await expect(page.getByTestId("calendar-day-column")).toHaveCount(7);
});

test("each week day header links to that day's Day view, and Week returns to the week holding it", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Admin", start: at("2026-03-10", 14), seconds: 3600 }]);
  await page.goto(WEEK);
  await expect(page.getByTestId("calendar-day-header").getByRole("link")).toHaveCount(7);
  const tuesday = header(page, "2026-03-10").getByRole("link", { name: "Show Tuesday, March 10" });
  // CLK-242: the link's name has to contain its visible text, so the two parts are separate words.
  await expect(tuesday).toHaveText("Tue 10");
  await expect(tuesday).toHaveAttribute("href", "/calendar?view=day&date=2026-03-10");
  await expect(header(page, "2026-03-10").getByTestId("calendar-day-total")).toHaveText("1:00:00");

  await tuesday.click();
  await expect(page).toHaveURL(/\/calendar\?view=day&date=2026-03-10$/);
  await expect(page.getByTestId("calendar-day-column")).toHaveCount(1);
  await expect(page.getByTestId("calendar-day-column")).toHaveAttribute("data-date", "2026-03-10");
  await expect(page.getByTestId("calendar-day-header").getByRole("link")).toHaveCount(0);

  await page.getByRole("link", { name: "Week", exact: true }).click();
  await expect(page.getByTestId("calendar-day-column")).toHaveCount(7);
  await expect(page.getByTestId("calendar-day-column").first()).toHaveAttribute("data-date", MON);
});

test("a day header link is reached by keyboard, shows a focus ring and is at least 24px tall", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Admin", start: at(MON, 14), seconds: 3600 }]);
  await page.goto(WEEK);
  const monday = header(page, MON).getByRole("link", { name: "Show Monday, March 9" });
  await expect(monday).toHaveCSS("box-shadow", "none");
  // The zoom buttons in the grid's corner are the last stop before the first day header.
  await page.getByRole("button", { name: "Zoom in" }).focus();
  await page.keyboard.press("Tab");
  await expect(monday).toBeFocused();
  await expect(monday).not.toHaveCSS("box-shadow", "none");
  expect((await box(monday)).height).toBeGreaterThanOrEqual(24);
});

test("an empty week or day offers a Track time link to the tracker, readable at 375px", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  for (const [url, line] of [
    [WEEK, "No time tracked this week. Track time"],
    ["/calendar?view=day&date=2026-03-09", "No time tracked this day. Track time"],
  ] as const) {
    await page.goto(url);
    await expect(page.getByTestId("calendar-empty")).toHaveText(line);
    const link = page.getByTestId("calendar-empty").getByRole("link", { name: "Track time" });
    await expect(link).toHaveAttribute("href", "/tracker");
    await expect(link).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  await page.getByRole("link", { name: "Track time" }).click();
  await expect(page).toHaveURL(/\/tracker$/);
});

test("a range with entries has no Track time link", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Admin", start: at(MON, 9), seconds: 3600 }]);
  for (const url of [WEEK, "/calendar?view=day&date=2026-03-09"]) {
    await page.goto(url);
    await expect(page.getByTestId("calendar-block")).toHaveCount(1);
    await expect(page.getByRole("link", { name: "Track time" })).toHaveCount(0);
  }
});

test("a range holding only the running timer has no Track time link", async ({ page, db, workspace }) => {
  const midnight = startOfLocalDay(localDate(new Date(), timeZone), timeZone).getTime();
  await seed(db, workspace, [{ description: "Only the timer", start: new Date(Math.max(Date.now() - 5 * 60_000, midnight)), seconds: null }]);
  await page.goto("/calendar?view=day");
  await expect(page.locator('[data-testid="calendar-block"][data-running="true"]')).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Track time" })).toHaveCount(0);
});

test("forged view and date parameters fall back to this week instead of failing", async ({ page }) => {
  for (const query of ["view=month", "date=2026-13-45", "date=9999-01-01", "view=day&date=nonsense"]) {
    const res = await page.goto(`/calendar?${query}`);
    expect(res?.status()).toBe(200);
    await expect(page.getByTestId("calendar-day-column").first()).toBeVisible();
  }
});

test("clicking a block opens the editor: change the description and the block updates; Delete removes it", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Before", start: at(MON, 9), seconds: 3600 }]);
  await page.goto(WEEK);
  await calendarOpened(page);
  await block(page, "Before").click();
  const dialog = page.getByRole("dialog", { name: "Edit entry" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Continue" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "More actions" })).toHaveCount(0);
  await dialog.getByTitle("Edit description").click();
  await page.getByLabel("Edit description").fill("After");
  await page.keyboard.press("Enter");
  await expect(block(page, "After")).toBeVisible();
  await expect(block(page, "Before")).toHaveCount(0);
  await expect
    .poll(async () => (await db<{ description: string }[]>`select description from time_entries where workspace_id = ${workspace.id}`)[0]?.description)
    .toBe("After");

  await dialog.getByRole("button", { name: "Delete" }).click();
  await expect(dialog).toBeHidden();
  await expect(block(page, "After")).toHaveCount(0);
  await expect.poll(async () => (await db`select 1 from time_entries where workspace_id = ${workspace.id}`).length).toBe(0);
});

test("the editor changes the times and the block moves with them", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Move me", start: at(MON, 9), seconds: 3600 }]);
  await page.goto(WEEK);
  await calendarOpened(page);
  await block(page, "Move me").click();
  const dialog = page.getByRole("dialog", { name: "Edit entry" });
  await dialog.getByTitle("Edit start, end and date").click();
  await page.getByLabel("Start time").fill("11:00");
  await page.getByLabel("End time").fill("12:30");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.keyboard.press("Escape");
  const col = await box(column(page, MON));
  const b = await box(block(page, "Move me"));
  await expect.poll(async () => Math.round((await box(block(page, "Move me"))).y - col.y)).toBe(660);
  expect(Math.round(b.height)).toBeGreaterThan(0);
});

test("at 375px the week and the day view fit the page; a block can still be opened", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Phone entry", start: at(MON, 9), seconds: 3600 }]);
  await page.setViewportSize({ width: 375, height: 812 });
  for (const url of [WEEK, "/calendar?view=day&date=2026-03-09"]) {
    await page.goto(url);
    await expect(page.getByTestId("calendar-day-column").first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(dateField(page)).toBeVisible();
  }
  await calendarOpened(page);
  await page.getByTestId("calendar-block").filter({ hasText: "Phone entry" }).click();
  await expect(page.getByRole("dialog", { name: "Edit entry" })).toBeVisible();
  const dialog = await box(page.getByRole("dialog", { name: "Edit entry" }));
  expect(dialog.x).toBeGreaterThanOrEqual(0);
  expect(dialog.x + dialog.width).toBeLessThanOrEqual(375);
});

test("the date field opens two months and presets; a day picks its whole week, and the keyboard alone can do it", async ({ page }) => {
  await page.goto(WEEK);
  await expect(dateField(page)).toHaveAccessibleName("Select dates: Mar 9 – 15, 2026");
  await dateField(page).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Choose dates" });
  await expect(dialog.getByRole("grid")).toHaveCount(2);
  for (const name of ["Today", "Yesterday", "This week", "Last week"]) await expect(dialog.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Wednesday, March 11, 2026" })).toBeFocused();
  await expect(dialog.getByRole("gridcell", { selected: true })).toHaveCount(7);

  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(page).toHaveURL(/view=week&date=2026-03-18$/);
  await expect(page.getByTestId("calendar-range")).toHaveText("Mar 16 – 22, 2026");
  await expect(dateField(page)).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("button", { name: "Wednesday, March 18, 2026" })).toBeFocused();
  await page.keyboard.press("PageUp");
  await expect(dialog.getByRole("button", { name: "Wednesday, February 18, 2026" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await dateField(page).click();
  await dialog.getByRole("button", { name: "Last week" }).click();
  await expect(dateField(page)).toHaveText(new RegExp(`^Last week ${monthDay(addDays(startOfWeekDate(localDate(new Date(), timeZone), 1), -7))}(, \\d{4})? – `));
  await expect(page.getByTestId("calendar-day-column")).toHaveCount(7);
});

test("a date typed in the date field opens its week, or its day in Day view, however far back", async ({ page }) => {
  await page.goto(WEEK);
  await typeDates(page, { "Go to date": "2024-02-29" });
  await expect(page).toHaveURL(/view=week&date=2024-02-29$/);
  await expect(page.getByTestId("calendar-range")).toHaveText("Feb 26 – Mar 3, 2024");
  await expect(dateField(page)).toBeFocused();
  await page.getByRole("link", { name: "Day", exact: true }).click();
  await expect(page.getByTestId("calendar-range")).toHaveText("Thu, Feb 29, 2024");
  await typeDates(page, { "Go to date": "2024-01-02" });
  await expect(page).toHaveURL(/view=day&date=2024-01-02$/);
  await expect(page.getByTestId("calendar-range")).toHaveText("Tue, Jan 2, 2024");
});

test("zooming out until the day is short and back in keeps the time at the top", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Early", start: at(MON, 9), seconds: 3600 }]);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(WEEK);
  await calendarOpened(page);
  const top = () => page.getByTestId("calendar-scroll").evaluate((el) => el.scrollTop);
  const opened = await top();
  expect(opened).toBeGreaterThan(400);
  await page.getByRole("button", { name: "Zoom out" }).click();
  // At two hours a slot the whole day is 720 px, so the grid can't be scrolled to 09:00.
  await expect.poll(top).toBeLessThan(270);
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect.poll(top).toBe(opened);
});

test("the settings menu picks a time slot directly", async ({ page }) => {
  await page.goto(WEEK);
  await calendarOpened(page);
  await page.getByRole("button", { name: "Calendar settings" }).click();
  await page.getByRole("radio", { name: "15 minutes" }).check();
  await expect(page).toHaveURL(/zoom=15$/);
  await expect(page.getByTestId("calendar-hour-label").nth(1)).toHaveText("12:15 AM");
});

test("zoom steps from 5 to 120 minutes, keeps blocks to the minute and stays in the URL", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Standup", start: at(MON, 9), seconds: 15 * 60 }]);
  await page.goto(WEEK);
  const zoomIn = page.getByRole("button", { name: "Zoom in" });
  const zoomOut = page.getByRole("button", { name: "Zoom out" });
  const height = async () => Math.round((await box(block(page, "Standup"))).height);
  const top = async () => Math.round((await box(block(page, "Standup"))).y - (await box(column(page, MON))).y);
  expect([await top(), await height()]).toEqual([540, 24]);

  for (const [slot, expectedTop, expectedHeight] of [[30, 1080, 30], [15, 2160, 60], [10, 3240, 90], [5, 6480, 180]] as const) {
    await zoomIn.click();
    await expect(page).toHaveURL(new RegExp(`zoom=${slot}$`));
    await expect.poll(async () => [await top(), await height()]).toEqual([expectedTop, expectedHeight]);
  }
  await expect(zoomIn).toBeDisabled();

  await page.reload();
  await expect.poll(height).toBe(180);
  await page.getByRole("link", { name: "Next week" }).click();
  await expect(page).toHaveURL(/date=2026-03-18&zoom=5$/);

  for (let i = 0; i < 5; i++) await zoomOut.click();
  await expect(page).toHaveURL(/zoom=120$/);
  await expect(zoomOut).toBeDisabled();
});

test("a click on empty time opens a form for that moment, and Save puts the entry there", async ({ page, db, workspace }) => {
  await page.goto(WEEK);
  await column(page, MON).click({ position: { x: 20, y: 8 * 60 + 40 } });
  const dialog = page.getByRole("dialog", { name: "Add entry" });
  await expect(dialog.getByLabel("Date")).toHaveValue(MON);
  await expect(dialog.getByLabel("Start")).toHaveValue("08:30");
  await expect(dialog.getByLabel("End")).toHaveValue("09:30");
  await dialog.getByLabel("Description").fill("Planned from the grid");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(column(page, MON).getByTestId("calendar-block")).toContainText("Planned from the grid");
  const [row] = await db<{ started_at: Date; duration_seconds: number }[]>`select started_at, duration_seconds from time_entries where workspace_id = ${workspace.id}`;
  expect(row).toEqual({ started_at: at(MON, 8, 30), duration_seconds: 3600 });
});

test("an overlap is asked about before the new entry is saved, and a day's + button adds by keyboard", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Already there", start: at(MON, 9), seconds: 3600 }]);
  await page.goto(WEEK);
  await page.getByRole("button", { name: "Add entry on Monday, March 9" }).press("Enter");
  const dialog = page.getByRole("dialog", { name: "Add entry" });
  await expect(dialog.getByLabel("Start")).toHaveValue("09:00");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByTestId("entry-confirm")).toContainText("Overlaps 1 entry");
  expect((await db`select 1 from time_entries where workspace_id = ${workspace.id}`).length).toBe(1);
  await dialog.getByRole("button", { name: "Save anyway" }).click();
  await expect(dialog).toBeHidden();
  await expect(column(page, MON).getByTestId("calendar-block")).toHaveCount(2);
});

test("the new entry's dialog stays open while it saves: a refusal shows there, with what was typed", async ({ page }) => {
  await page.goto(WEEK);
  await calendarOpened(page);
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/calendar*", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    await held;
    await route.abort();
  });
  await page.getByRole("button", { name: "Add entry on Monday, March 9" }).click();
  const dialog = page.getByRole("dialog", { name: "Add entry" });
  await dialog.getByLabel("Description").fill("Typed with care");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByRole("button", { name: "Save" })).toHaveAttribute("aria-busy", "true");
  await page.keyboard.press("Escape");
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog.getByRole("button", { name: "Cancel" })).toBeDisabled();
  await expect(dialog).toBeVisible();
  release();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.getByLabel("Description")).toHaveValue("Typed with care");
  // The draft is still unsaved, so leaving asks first.
  await page.keyboard.press("Escape");
  await dialog.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(dialog).toBeHidden();
});

const WAYS_OUT: [string, (page: Page, dialog: Locator) => Promise<void>][] = [
  ["Escape", (page) => page.keyboard.press("Escape")],
  ["the X", (_, dialog) => dialog.getByRole("button", { name: "Close" }).click()],
  ["Cancel", (_, dialog) => dialog.getByRole("button", { name: "Cancel" }).click()],
  ["a click outside", (page) => page.mouse.click(5, 5)],
];

for (const [way, leave] of WAYS_OUT) {
  test(`closing Add entry by ${way} asks before it drops typed text, and not for an untouched form`, async ({ page }) => {
    await page.goto(WEEK);
    await calendarOpened(page);
    const add = page.getByRole("button", { name: "Add entry on Monday, March 9" });
    const dialog = page.getByRole("dialog", { name: "Add entry" });
    const question = dialog.getByRole("group", { name: "Discard what you typed?" });

    await add.click();
    await expect(dialog.getByLabel("Description")).toBeFocused();
    await leave(page, dialog);
    await expect(dialog).toBeHidden();

    await add.click();
    await dialog.getByLabel("Description").fill("Half a thought");
    await leave(page, dialog);
    await expect(question.getByRole("button", { name: "Keep editing" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(question).toHaveCount(0);
    await expect(dialog.getByLabel("Description")).toHaveValue("Half a thought");
    await expect(dialog.getByLabel("Description")).toBeFocused();

    await leave(page, dialog);
    await question.getByRole("button", { name: "Keep editing" }).click();
    await expect(dialog.getByLabel("Description")).toBeFocused();

    await leave(page, dialog);
    await question.getByRole("button", { name: "Discard", exact: true }).click();
    await expect(dialog).toBeHidden();
    await add.click();
    await expect(dialog.getByLabel("Description")).toHaveValue("");
  });
}

/** "Dec 7" for a civil date. */
const monthDay = (date: string) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`));

/** The toolbar's parts: none past the screen, over another or cut. */
async function expectToolbarWhole(page: Page, width: number) {
  const toolbar = page.getByTestId("calendar-toolbar");
  const parts = [
    toolbar.getByRole("group", { name: "View" }),
    toolbar.getByRole("button", { name: "Calendar settings" }),
    dateField(page),
    toolbar.getByRole("link", { name: "Previous week" }),
    toolbar.getByRole("link", { name: "Next week" }),
    page.getByTestId("calendar-range-total"),
  ];
  const boxes = await Promise.all(parts.map((part) => box(part)));
  boxes.forEach((a, i) => {
    expect(a.x, `part ${i} at ${width}`).toBeGreaterThanOrEqual(0);
    expect(a.x + a.width, `part ${i} at ${width}`).toBeLessThanOrEqual(width);
    boxes.slice(i + 1).forEach((b, j) => {
      // The two arrows share a border.
      const apart = a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1 || a.y + a.height <= b.y + 1 || b.y + b.height <= a.y + 1;
      expect(apart, `parts ${i} and ${i + 1 + j} overlap at ${width}`).toBe(true);
    });
  });
  // Every word of the date field is drawn whole, inside the field.
  const cut = await dateField(page).evaluate((button) => {
    const edge = button.getBoundingClientRect();
    return [button, ...button.querySelectorAll("span")].some((el) => {
      const r = el.getBoundingClientRect();
      // Text for screen readers only is one pixel wide.
      return r.width > 1 && (el.scrollWidth > el.clientWidth + 1 && el.clientWidth > 0 ? true : r.right > edge.right + 1 || r.bottom > edge.bottom + 1 || r.top < edge.top - 1);
    });
  });
  expect(cut, `the date field is cut at ${width}`).toBe(false);
  // From a tablet up, the switch and the date field share a row.
  if (width >= 768) expect(Math.abs(boxes[0]!.y - boxes[2]!.y), `the date field drops to a second row at ${width}`).toBeLessThan(2);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

for (const width of [1440, 768, 375, 320]) {
  test(`the date field names the days of every week and the toolbar stays whole at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 812 });
    const thisMonday = startOfWeekDate(localDate(new Date(), timeZone), 1);
    for (const [url, name, first] of [
      ["/calendar", "This week", thisMonday],
      [`/calendar?view=week&date=${addDays(thisMonday, -7)}`, "Last week", addDays(thisMonday, -7)],
    ] as const) {
      await page.goto(url);
      await calendarOpened(page);
      await expect(page.getByTestId("calendar-range")).toHaveText(new RegExp(`^${name} ${monthDay(first)}(, \\d{4})? – `));
      await expectToolbarWhole(page, width);
    }
    for (const [date, range] of [
      ["2025-03-12", "Mar 10 – 16, 2025"],
      ["2026-12-30", "Dec 28, 2026 – Jan 3, 2027"],
    ] as const) {
      await page.goto(`/calendar?view=week&date=${date}`);
      await calendarOpened(page);
      // A week that is "This week" or "Last week" on the day of the run has that name in front.
      await expect(page.getByTestId("calendar-range")).toContainText(range);
      await expectToolbarWhole(page, width);
    }
  });
}

test("back-to-back short entries become one stack that opens each of them; no lane is invented", async ({ page, db, workspace }) => {
  await seed(db, workspace, [
    { description: "First ping", start: at(MON, 2), seconds: 600 },
    { description: "Second ping", start: at(MON, 2, 10), seconds: 300 },
  ]);
  await page.goto(WEEK);
  const stack = page.getByTestId("calendar-stack");
  await expect(stack).toHaveText("2 short entries · 0:15:00");
  await expect(stack).toBeVisible();
  expect((await box(stack)).height).toBeGreaterThanOrEqual(24);
  await stack.click();
  await page.getByRole("dialog", { name: "2 short entries · 0:15:00" }).getByRole("button", { name: /Second ping/ }).click();
  await expect(page.getByRole("dialog", { name: "Edit entry" })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(page.getByTestId("calendar-block")).toHaveCount(2);
  await expect(stack).toHaveCount(0);
});

test("a week draws five entries at once; a sixth lane would be under 28px, so the rest are listed behind +N", async ({ page, db, workspace }) => {
  const cluster = (date: string, count: number) => Array.from({ length: count }, (_, i) => ({ description: `Cluster ${date} ${i}`, start: at(date, 9, i * 5), seconds: 3600 }));
  await seed(db, workspace, [...cluster(MON, 5), ...cluster("2026-03-10", 6)]);
  // At 1440px a day column is about 160px.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(WEEK);
  await calendarOpened(page);
  await expect(column(page, MON).getByTestId("calendar-block")).toHaveCount(5);
  await expect(column(page, MON).getByTestId("calendar-stack")).toHaveCount(0);
  await expect(column(page, "2026-03-10").getByTestId("calendar-block")).toHaveCount(4);
  const stack = page.getByTestId("calendar-stack");
  await expect(stack).toHaveText("+2");
  for (const item of await page.getByTestId("calendar-block").all()) expect((await box(item)).width).toBeGreaterThanOrEqual(26);
  expect((await box(stack)).width).toBeGreaterThanOrEqual(24);
});

test("entries out of sight are counted and one click reaches them; the grid is the only thing that scrolls", async ({ page, db, workspace }) => {
  await seed(db, workspace, [
    { description: "Early", start: at(MON, 1), seconds: 3600 },
    { description: "Night", start: at(MON, 22), seconds: 3600 },
  ]);
  await page.goto(WEEK);
  const scroller = page.getByTestId("calendar-scroll");
  await expect.poll(() => scroller.evaluate((el) => el.scrollTop)).toBe(60);
  await page.getByRole("button", { name: "Next 10 PM, later on Monday, March 9" }).click();
  await expect(block(page, "Night")).toBeInViewport();
  await page.getByRole("button", { name: "Earlier 1 AM, earlier on Monday, March 9" }).click();
  await expect(block(page, "Early")).toBeInViewport();
  expect(await page.locator("main").evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
});

test("at 375px a week is a strip of days that opens with today in view", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/calendar");
  const today = localDate(new Date(), timeZone);
  await expect(header(page, today)).toBeInViewport({ ratio: 0.9 });
  const col = await box(column(page, today));
  expect(col.width).toBeGreaterThan(90);
  expect(await page.getByTestId("calendar-scroll").evaluate((el) => el.scrollWidth > el.clientWidth * 2)).toBe(true);
});

test("at 375px today stays in view while zooming and after a reload at another zoom", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/calendar");
  const today = localDate(new Date(), timeZone);
  const left = () => page.getByTestId("calendar-scroll").evaluate((el) => el.scrollLeft);
  await expect(header(page, today)).toBeInViewport({ ratio: 0.9 });
  const opened = await left();
  // Real pointer clicks: they focus the button, and a focused button must not pull the strip back to Monday.
  for (const [name, slot] of [["Zoom out", "120 min"], ["Zoom in", "60 min"], ["Zoom in", "30 min"]] as const) {
    await page.getByRole("button", { name }).click();
    await expect(page.getByRole("status", { name: "Time slot" })).toHaveText(slot);
    expect(await left()).toBe(opened);
  }
  await page.reload();
  await expect(header(page, today)).toBeInViewport({ ratio: 0.9 });
});

const cutOff = (el: Element) => el.scrollWidth > el.clientWidth + 1;
/** Pixels between the drawn text and the room inside the chip's border: under 0 the number is cut. */
const spare = (el: Element) => {
  const text = document.createRange();
  text.selectNodeContents(el);
  return el.clientWidth - text.getBoundingClientRect().width;
};

test("a phone's column draws three overlapping entries; their names say what a thin lane has no room for", async ({ page, db, workspace }) => {
  await seed(db, workspace, [
    { description: "Homepage build", start: at(MON, 9), seconds: 7200 },
    { description: "Review thread", start: at(MON, 9, 30), seconds: 3600 },
    { description: "Pairing", start: at(MON, 10), seconds: 5400 },
  ]);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(WEEK);
  await calendarOpened(page);
  await expect(page.getByTestId("calendar-block")).toHaveCount(3);
  await expect(page.getByTestId("calendar-stack")).toHaveCount(0);
  for (const item of await page.getByTestId("calendar-block").all()) expect((await box(item)).width).toBeGreaterThanOrEqual(26);
  await expect(block(page, "Homepage build")).toHaveText("Homepage build");
  await expect(block(page, "Homepage build")).toHaveAccessibleName(/^Homepage build, 2:00:00, /);
});

test("with five entries at once a phone keeps the longest and lists the others whole behind a +3 that is not cut", async ({ page, db, workspace }) => {
  const long = "Rollback and database check with the hosting provider on the other line";
  await seed(db, workspace, [
    { description: "Customer messages", start: at(MON, 9), seconds: 7200 },
    { description: "Incident: checkout is down", start: at(MON, 9, 5), seconds: 3 * 3600 },
    { description: long, start: at(MON, 9, 30), seconds: 5400 },
    { description: "Status page updates", start: at(MON, 10), seconds: 3600 },
    { description: "Postmortem outline", start: at(MON, 10, 15), seconds: 5400 },
  ]);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(WEEK);
  await calendarOpened(page);
  await expect(page.getByTestId("calendar-block")).toHaveCount(2);
  const [longest, other] = [await box(block(page, "Incident")), await box(block(page, "Customer messages"))];
  expect(longest.x).toBeLessThan(other.x);
  const stack = page.getByTestId("calendar-stack");
  await expect(stack).toHaveText("+3");
  const chip = await box(stack);
  expect(chip.width).toBeGreaterThanOrEqual(24);
  expect(chip.height).toBeGreaterThanOrEqual(24);
  expect(await stack.evaluate(spare)).toBeGreaterThanOrEqual(0);

  await stack.click();
  const list = page.getByRole("dialog", { name: "+3 more entries" });
  await expect(list.getByRole("button")).toHaveCount(3);
  const name = list.getByText(long, { exact: true });
  await expect(name).toBeInViewport({ ratio: 1 });
  expect(await name.evaluate(cutOff)).toBe(false);
  await list.getByRole("button", { name: /Status page updates/ }).click();
  await expect(page.getByRole("dialog", { name: "Edit entry" })).toBeVisible();
});

test("the +N chip draws a number of two digits whole", async ({ page, db, workspace }) => {
  // A phone keeps two lanes. "+88" is the widest number of two digits.
  const atOnce = (date: string, count: number) => Array.from({ length: count }, (_, i) => ({ description: `At once ${i}`, start: at(date, 9), seconds: 3600 }));
  await seed(db, workspace, [...atOnce(MON, 22), ...atOnce("2026-03-10", 90)]);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(WEEK);
  await calendarOpened(page);
  for (const [date, text] of [[MON, "+20"], ["2026-03-10", "+88"]] as const) {
    const chip = column(page, date).getByTestId("calendar-stack");
    await expect(chip).toHaveText(text);
    expect(await chip.evaluate(spare)).toBeGreaterThanOrEqual(0);
  }
});

test("a short entry covers no text: a longer one starts its title below it, one without room sits beside it", async ({ page, db, workspace }) => {
  await seed(db, workspace, [
    { description: "Quick call", start: at(MON, 9), seconds: 300 },
    { description: "Long build", start: at(MON, 9, 5), seconds: 175 * 60 },
    { description: "Ping", start: at("2026-03-10", 9), seconds: 300 },
    { description: "Half an hour", start: at("2026-03-10", 9, 10), seconds: 1800 },
  ]);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(WEEK);
  await calendarOpened(page);
  const call = await box(block(page, "Quick call"));
  const title = await box(block(page, "Long build").locator("span").first());
  expect(title.y).toBeGreaterThanOrEqual(call.y + call.height);
  const ping = await box(block(page, "Ping"));
  const half = await box(block(page, "Half an hour"));
  expect(half.x + half.width).toBeLessThanOrEqual(ping.x + 1);
  await expect(page.getByTestId("calendar-stack")).toHaveCount(0);
});

test("on a phone, cues belong to the columns on screen and never sit over the gutter", async ({ page, db, workspace }) => {
  await seed(db, workspace, [
    { description: "Monday night", start: at(MON, 22), seconds: 3600 },
    { description: "Sunday night", start: at("2026-03-15", 23), seconds: 3600 },
    { description: "Morning", start: at(MON, 7), seconds: 3600 },
  ]);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(WEEK);
  const monday = page.getByRole("button", { name: "Next 10 PM, later on Monday, March 9" });
  const sunday = page.getByRole("button", { name: "Next 11 PM, later on Sunday, March 15" });
  await expect(monday).toBeVisible();
  await expect(sunday).toHaveCount(0);
  const grid = page.getByTestId("calendar-scroll");
  expect((await box(monday)).x).toBeGreaterThanOrEqual((await box(grid)).x + 64);
  await grid.evaluate((el) => (el.scrollLeft = el.scrollWidth));
  await expect(sunday).toBeVisible();
  await expect(monday).toHaveCount(0);
});

test("on a phone the picker puts the month in use first, with one pair of arrows", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(WEEK);
  await dateField(page).click();
  const dialog = page.getByRole("dialog", { name: "Choose dates" });
  const march = dialog.getByRole("grid", { name: "March 2026" });
  expect((await box(march)).y).toBeLessThan((await box(dialog.getByRole("grid", { name: "February 2026" }))).y);
  await expect(dialog.getByRole("button", { name: "Show earlier month" })).toHaveCount(1);
  await expect(dialog.getByRole("button", { name: "Show later month" })).toHaveCount(1);
  await dialog.getByRole("button", { name: "Show earlier month" }).click();
  await expect(dialog.getByRole("button", { name: "Show earlier month" })).toHaveCount(1);
});
