import type { Locator, Page } from "@playwright/test";
import type postgres from "postgres";
import { addDays, localDate, startOfLocalDay, startOfWeekDate } from "../../src/lib/time";
import { expect, SIGNED_OUT, test, type Workspace } from "./fixtures/account";
import { calendarOpened, shownBox as box } from "./helpers";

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
/** Week and Day are a toggle group; the pressed one is the view on screen. */
const viewButton = (page: Page, name: "Week" | "Day"): Locator => page.getByRole("button", { name, exact: true });
const dateField = (page: Page): Locator => page.getByRole("button", { name: /^Date range:/ });
const picker = (page: Page): Locator => page.getByRole("dialog", { name: "Choose dates" });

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
  const tall = block(page, "Quarterly planning").locator("span > span").first();
  expect((await box(tall)).height).toBeGreaterThan(32);
  expect((await box(tall)).height).toBeLessThanOrEqual(120 - 4 - 16);
  const short = block(page, "Short slot").locator("span > span").first();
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

test("the running timer is drawn up to now with a still edge, and a now line marks the time", async ({ page, db, workspace }) => {
  const midnight = startOfLocalDay(localDate(new Date(), timeZone), timeZone).getTime();
  await seed(db, workspace, [{ description: "Running right now", start: new Date(Math.max(Date.now() - 20 * 60_000, midnight)), seconds: null }]);
  await page.goto("/calendar");
  await calendarOpened(page);
  const running = page.locator('[data-testid="calendar-block"][data-running="true"]');
  await expect(running).toHaveCount(1);
  await expect(running).toContainText("Running right now");
  await expect(running.getByTestId("calendar-running-edge")).toBeVisible();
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
  for (const control of [page.getByRole("link", { name: "Previous week" }), page.getByRole("link", { name: "Next week" }), dateField(page)]) {
    await expect(control).not.toHaveCSS("border-top-color", "rgba(0, 0, 0, 0)");
  }
  await page.getByRole("link", { name: "Next week" }).click();
  await expect(page).toHaveURL(/date=2026-03-18/);
  await expect(page.getByTestId("calendar-range")).toHaveText("Mar 16 – 22, 2026");
  await page.getByRole("link", { name: "Previous week" }).click();
  await expect(page.getByTestId("calendar-range")).toHaveText("Mar 9 – 15, 2026");
  await page.getByRole("link", { name: "Previous week" }).click();
  await expect(page.getByTestId("calendar-range")).toHaveText("Mar 2 – 8, 2026");

  await viewButton(page, "Day").click();
  await expect(page).toHaveURL(/view=day/);
  await expect(page.getByTestId("calendar-day-column")).toHaveCount(1);
  await expect(viewButton(page, "Day")).toHaveAttribute("aria-pressed", "true");
  const first = await page.getByTestId("calendar-range").innerText();
  await page.getByRole("link", { name: "Next day" }).click();
  await expect(page.getByTestId("calendar-range")).not.toHaveText(first);

  await dateField(page).click();
  await picker(page).getByRole("button", { name: "Today", exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/calendar\\?view=day&date=${localDate(new Date(), timeZone)}$`));
  await expect(page.getByTestId("calendar-day-column")).toHaveAttribute("data-date", localDate(new Date(), timeZone));
  await expect(page.getByTestId("calendar-range")).toHaveText("Today");
  await viewButton(page, "Week").click();
  await expect(page.getByTestId("calendar-day-column")).toHaveCount(7);
});

test("each week day header links to that day's Day view, and Week returns to the week holding it", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Admin", start: at("2026-03-10", 14), seconds: 3600 }]);
  await page.goto(WEEK);
  await expect(page.getByTestId("calendar-day-header").getByRole("link")).toHaveCount(7);
  const tuesday = header(page, "2026-03-10").getByRole("link", { name: "Show Tuesday, March 10" });
  await expect(tuesday).toHaveText("Tue 10");
  await expect(tuesday).toHaveAttribute("href", "/calendar?view=day&date=2026-03-10");
  await expect(header(page, "2026-03-10").getByTestId("calendar-day-total")).toHaveText("1:00:00");

  await tuesday.click();
  await expect(page).toHaveURL(/\/calendar\?view=day&date=2026-03-10$/);
  await expect(page.getByTestId("calendar-day-column")).toHaveCount(1);
  await expect(page.getByTestId("calendar-day-column")).toHaveAttribute("data-date", "2026-03-10");
  await expect(page.getByTestId("calendar-day-header").getByRole("link")).toHaveCount(0);

  await viewButton(page, "Week").click();
  await expect(page.getByTestId("calendar-day-column")).toHaveCount(7);
  await expect(page.getByTestId("calendar-day-column").first()).toHaveAttribute("data-date", MON);
});

test("a day header link is reached by keyboard, shows a focus ring and is at least 24px tall", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Admin", start: at(MON, 14), seconds: 3600 }]);
  await page.goto(WEEK);
  const monday = header(page, MON).getByRole("link", { name: "Show Monday, March 9" });
  await expect(monday).toHaveCSS("box-shadow", "none");
  await page.getByRole("button", { name: "Add entry" }).focus();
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
    await expect(dateField(page)).toBeInViewport({ ratio: 1 });
  }
  await calendarOpened(page);
  await page.getByTestId("calendar-block").filter({ hasText: "Phone entry" }).click();
  await expect(page.getByRole("dialog", { name: "Edit entry" })).toBeVisible();
  const dialog = await box(page.getByRole("dialog", { name: "Edit entry" }));
  expect(dialog.x).toBeGreaterThanOrEqual(0);
  expect(dialog.x + dialog.width).toBeLessThanOrEqual(375);
});

test("the picker's shortcuts and days move the calendar; in Week view a click picks the whole week", async ({ page }) => {
  await page.goto(WEEK);
  await dateField(page).click();
  await expect(picker(page).getByRole("grid")).toHaveCount(2);
  await picker(page).locator('[data-day="2026-03-19"] button').click();
  await expect(page).toHaveURL(/view=week&date=2026-03-19$/);
  await expect(page.getByTestId("calendar-range")).toHaveText("Mar 16 – 22, 2026");

  await dateField(page).click();
  await picker(page).getByRole("button", { name: "Last week" }).click();
  await expect(page.getByTestId("calendar-range")).toHaveText("Last week");
  const lastMonday = addDays(startOfWeekDate(localDate(new Date(), timeZone), 1), -7);
  await expect(page.getByTestId("calendar-day-column").first()).toHaveAttribute("data-date", lastMonday);
});

test("the picker works from the keyboard: it opens on the date shown, arrows move, Enter picks, Escape closes", async ({ page }) => {
  await page.goto("/calendar?view=day&date=2026-03-11");
  await dateField(page).focus();
  await page.keyboard.press("Enter");
  await expect(picker(page).locator('[data-day="2026-03-11"] button')).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(picker(page).locator('[data-day="2026-03-12"] button')).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/view=day&date=2026-03-12$/);
  await expect(picker(page)).toBeHidden();
  await page.keyboard.press("Enter");
  await expect(picker(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker(page)).toBeHidden();
  await expect(dateField(page)).toBeFocused();
});

test("zoom steps the slot from 5 to 120 minutes, keeps blocks exact and stays in the URL", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Exact", start: at(MON, 9), seconds: 5400 }]);
  await page.goto(WEEK);
  const zoomIn = page.getByRole("button", { name: "Zoom in" });
  const zoomOut = page.getByRole("button", { name: "Zoom out" });
  const drawn = async () => {
    const [col, b] = [await column(page, MON).boundingBox(), await block(page, "Exact").boundingBox()];
    return col && b ? [Math.round(b.y - col.y), Math.round(b.height)] : null;
  };
  await zoomIn.click();
  await expect(page).toHaveURL(/zoom=30$/);
  await expect.poll(drawn).toEqual([1080, 180]);
  for (let i = 0; i < 3; i++) await zoomIn.click();
  await expect(zoomIn).toBeDisabled();
  await expect.poll(drawn).toEqual([6480, 1080]);
  await page.reload();
  await expect.poll(drawn).toEqual([6480, 1080]);
  for (let i = 0; i < 5; i++) await zoomOut.click();
  await expect(zoomOut).toBeDisabled();
  await expect.poll(drawn).toEqual([270, 45]);
  await page.getByRole("link", { name: "Next week" }).click();
  await expect(page).toHaveURL(/date=2026-03-18&zoom=120$/);
});

test("short back-to-back entries are one button that lists them, not side-by-side lanes", async ({ page, db, workspace }) => {
  await seed(db, workspace, [
    { description: "Ten minutes", start: at(MON, 2), seconds: 600 },
    { description: "Five minutes", start: at(MON, 2, 10), seconds: 300 },
  ]);
  await page.goto(WEEK);
  const group = column(page, MON).getByTestId("calendar-group");
  await expect(group).toContainText("2 entries");
  await expect(column(page, MON).getByTestId("calendar-block")).toHaveCount(0);
  await group.click();
  await page.getByRole("dialog", { name: "2 entries" }).getByRole("button", { name: /Five minutes/ }).click();
  await expect(page.getByRole("dialog", { name: "Edit entry" })).toBeVisible();
});

test("a click on an empty slot opens a form for that time, and Save adds the entry to the grid", async ({ page, db, workspace }) => {
  await page.goto(WEEK);
  await column(page, MON).click({ position: { x: 20, y: 9 * 60 + 20 } });
  const dialog = page.getByRole("dialog", { name: "Add entry" });
  await expect(dialog.getByLabel("Date")).toHaveValue(MON);
  await expect(dialog.getByLabel("Start")).toHaveValue("09:00");
  await expect(dialog.getByLabel("End")).toHaveValue("10:00");
  await dialog.getByRole("textbox", { name: "Description" }).fill("From the grid");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(block(page, "From the grid")).toContainText("1:00:00");
  await expect(page.getByTestId("calendar-total")).toHaveText("1:00:00");
  const [row] = await db<{ started_at: Date; duration_seconds: number }[]>`select started_at, duration_seconds from time_entries where workspace_id = ${workspace.id}`;
  expect(row).toEqual({ started_at: at(MON, 9), duration_seconds: 3600 });
});

test("a click on the last hour offers the whole hour, ending at midnight", async ({ page }) => {
  await page.goto(WEEK);
  await column(page, MON).click({ position: { x: 20, y: 23 * 60 + 20 } });
  const dialog = page.getByRole("dialog", { name: "Add entry" });
  await expect(dialog.getByLabel("Start")).toHaveValue("23:00");
  await expect(dialog.getByLabel("End")).toHaveValue("00:00");
  await expect(dialog.getByText("Ends the next day, 1:00:00 long.")).toBeVisible();
});

test("the page itself never scrolls: only the grid does, and it opens on the first entry", async ({ page, db, workspace }) => {
  await seed(db, workspace, [
    { description: "Early", start: at(MON, 5), seconds: 3600 },
    { description: "Night", start: at(MON, 22), seconds: 3600 },
  ]);
  await page.goto(WEEK);
  await expect.poll(() => page.getByTestId("calendar-scroll").evaluate((el) => el.scrollTop)).toBe(300);
  expect(await page.locator("main").evaluate((el) => el.scrollHeight - el.clientHeight)).toBe(0);
  await page.getByRole("button", { name: "1 later" }).click();
  await expect(block(page, "Night")).toBeInViewport();
});
