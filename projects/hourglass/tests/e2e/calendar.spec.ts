import AxeBuilder from "@axe-core/playwright";
import type { Locator, Page } from "@playwright/test";
import type postgres from "postgres";
import { addDays, localDate, startOfLocalDay, startOfWeekDate } from "../../src/lib/time";
import { expect, SIGNED_OUT, test, type Workspace } from "./fixtures/account";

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

/** The grid's body shows once the page is interactive: before that a click or a key press on the toolbar goes nowhere. */
const ready = (page: Page) => expect(page.getByTestId("calendar-day-column").first()).toBeVisible();

async function box(l: Locator) {
  // The grid's body is hidden until the page is interactive, and a hidden element has no box.
  await l.waitFor();
  const b = await l.boundingBox();
  if (!b) throw new Error("not visible");
  return b;
}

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
  const running = page.locator('[data-testid="calendar-block"][data-running="true"]');
  await expect(running).toHaveCount(1);
  await expect(running).toContainText("Running right now");
  await expect(running.getByTestId("calendar-running-edge")).toBeVisible();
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
  for (const name of ["Previous week", "Next week", "Select dates: Mar 9 – 15, 2026"]) {
    await expect(page.getByRole("button", { name })).not.toHaveCSS("border-top-color", "rgba(0, 0, 0, 0)");
  }
  await ready(page);
  await page.getByRole("button", { name: "Next week" }).click();
  await expect(page).toHaveURL(/date=2026-03-18/);
  await expect(page.getByTestId("calendar-range")).toHaveText("Mar 16 – 22, 2026");
  await page.getByRole("button", { name: "Previous week" }).click();
  await expect(page.getByTestId("calendar-range")).toHaveText("Mar 9 – 15, 2026");
  await page.getByRole("button", { name: "Previous week" }).click();
  await expect(page.getByTestId("calendar-range")).toHaveText("Mar 2 – 8, 2026");

  await page.getByRole("button", { name: "Day", exact: true }).click();
  await expect(page).toHaveURL(/view=day/);
  await expect(page.getByTestId("calendar-day-column")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Day", exact: true })).toHaveAttribute("aria-pressed", "true");
  const first = await page.getByTestId("calendar-range").innerText();
  await page.getByRole("button", { name: "Next day" }).click();
  await expect(page.getByTestId("calendar-range")).not.toHaveText(first);

  await page.getByRole("button", { name: /^Select dates/ }).click();
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await expect(page).toHaveURL(/\/calendar\?view=day$/);
  await expect(page.getByTestId("calendar-day-column")).toHaveAttribute("data-date", localDate(new Date(), timeZone));
  await expect(page.getByTestId("calendar-range")).toHaveText("Today");
  await page.getByRole("button", { name: "Week", exact: true }).click();
  await expect(page.getByTestId("calendar-day-column")).toHaveCount(7);
});

test("each week day header links to that day's Day view, and Week returns to the week holding it", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Admin", start: at("2026-03-10", 14), seconds: 3600 }]);
  await page.goto(WEEK);
  await expect(page.getByTestId("calendar-day-header").getByRole("link")).toHaveCount(7);
  const tuesday = header(page, "2026-03-10").getByRole("link", { name: "Show Tuesday, March 10" });
  await expect(tuesday).toHaveText("Tue, Mar 10");
  await expect(tuesday).toHaveAttribute("href", "/calendar?view=day&date=2026-03-10");
  await expect(header(page, "2026-03-10").getByTestId("calendar-day-total")).toHaveText("1:00:00");

  await tuesday.click();
  await expect(page).toHaveURL(/\/calendar\?view=day&date=2026-03-10$/);
  await expect(page.getByTestId("calendar-day-column")).toHaveCount(1);
  await expect(page.getByTestId("calendar-day-column")).toHaveAttribute("data-date", "2026-03-10");
  await expect(page.getByTestId("calendar-day-header").getByRole("link")).toHaveCount(0);

  await page.getByRole("button", { name: "Week", exact: true }).click();
  await expect(page.getByTestId("calendar-day-column")).toHaveCount(7);
  await expect(page.getByTestId("calendar-day-column").first()).toHaveAttribute("data-date", MON);
});

test("a day header link is reached by keyboard, shows a focus ring and is at least 24px tall", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Admin", start: at(MON, 14), seconds: 3600 }]);
  await page.goto(WEEK);
  const monday = header(page, MON).getByRole("link", { name: "Show Monday, March 9" });
  await expect(monday).toHaveCSS("box-shadow", "none");
  await page.getByRole("button", { name: /zoom in/i }).focus();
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
    await expect(page.getByRole("button", { name: /^Select dates/ })).toBeInViewport({ ratio: 1 });
  }
  await page.getByTestId("calendar-block").filter({ hasText: "Phone entry" }).click();
  await expect(page.getByRole("dialog", { name: "Edit entry" })).toBeVisible();
  const dialog = await box(page.getByRole("dialog", { name: "Edit entry" }));
  expect(dialog.x).toBeGreaterThanOrEqual(0);
  expect(dialog.x + dialog.width).toBeLessThanOrEqual(375);
});

// CLK-242: the calendar redesign (docs/design/ux-bench/brief.md).
const TUE = "2026-03-10";
const WED = "2026-03-11";
const DAY_WED = `/calendar?view=day&date=${WED}`;
const stacks = (page: Page) => page.getByTestId("calendar-stack");
const scroller = (page: Page) => page.getByTestId("calendar-scroll");
const trigger = (page: Page) => page.getByRole("button", { name: /^Select dates/ });
const picker = (page: Page) => page.getByRole("dialog", { name: "Select dates" });
const zoomIn = (page: Page) => page.getByRole("button", { name: /zoom in/i });
const zoomOut = (page: Page) => page.getByRole("button", { name: /zoom out/i });

test("the toolbar is one row (view switch, settings, date field, previous, next) with the week's total", async ({ page, db, workspace }) => {
  await seed(db, workspace, [
    { description: "One", start: at(MON, 9), seconds: 3600 },
    { description: "Two", start: at(TUE, 9), seconds: 5400 },
  ]);
  await page.goto(WEEK);
  await expect(page.getByTestId("calendar-range-total")).toHaveText("2:30:00");
  const controls = [
    page.getByRole("button", { name: "Week", exact: true }),
    page.getByRole("button", { name: "Calendar settings" }),
    trigger(page),
    page.getByRole("button", { name: "Previous week" }),
    page.getByRole("button", { name: "Next week" }),
  ];
  const boxes = await Promise.all(controls.map(box));
  const middles = boxes.map((b) => b.y + b.height / 2);
  expect(Math.max(...middles) - Math.min(...middles)).toBeLessThan(4);
  expect(boxes.map((b) => b.x)).toEqual(boxes.map((b) => b.x).sort((a, b) => a - b));
});

test("the grid fills the window under the toolbar and is the only thing that scrolls; day headers stick", async ({ page }) => {
  await page.goto(WEEK);
  await ready(page);
  const view = page.viewportSize()!;
  const grid = await box(scroller(page));
  expect(view.height - (grid.y + grid.height)).toBeLessThanOrEqual(16);
  expect(await page.locator("main").evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);
  const before = await box(header(page, MON));
  await scroller(page).evaluate((el) => (el.scrollTop += 300));
  expect((await box(header(page, MON))).y).toBe(before.y);
});

test("the date picker: two months, presets, a click picks the whole week, and the field names a preset", async ({ page }) => {
  await page.goto(WEEK);
  await ready(page);
  await trigger(page).click();
  await expect(picker(page).getByRole("grid")).toHaveCount(2);
  await expect(picker(page).getByRole("grid", { name: "March 2026" })).toBeVisible();
  await expect(picker(page).getByRole("grid", { name: "April 2026" })).toBeVisible();
  for (const name of ["Today", "Yesterday", "This week", "Last week"]) await expect(picker(page).getByRole("button", { name, exact: true })).toBeVisible();
  await expect(picker(page).locator('[role="gridcell"][aria-selected="true"]')).toHaveCount(7);

  await picker(page).getByRole("gridcell", { name: "Wednesday, March 25, 2026" }).click();
  await expect(picker(page)).toBeHidden();
  await expect(page).toHaveURL(/\/calendar\?view=week&date=2026-03-25$/);
  await expect(page.getByTestId("calendar-range")).toHaveText("Mar 23 – 29, 2026");

  await trigger(page).click();
  await picker(page).getByRole("button", { name: "Last week" }).click();
  await expect(page.getByTestId("calendar-range")).toHaveText("Last week");
  await trigger(page).click();
  await expect(picker(page).getByRole("button", { name: "Last week" })).toHaveAttribute("aria-current", "true");
  await picker(page).getByRole("button", { name: "Yesterday" }).click();
  await expect(page).toHaveURL(/view=day&date=/);
  await expect(page.getByTestId("calendar-range")).toHaveText("Yesterday");
  await page.reload();
  await expect(page.getByTestId("calendar-range")).toHaveText("Yesterday");
  await page.goBack();
  await expect(page.getByTestId("calendar-range")).toHaveText("Last week");
});

test("the date picker works by keyboard: arrows move, Enter picks, Escape closes and focus returns to the field", async ({ page }) => {
  await page.goto(DAY_WED);
  await ready(page);
  await trigger(page).focus();
  await page.keyboard.press("Enter");
  await expect(picker(page).getByRole("gridcell", { name: "Wednesday, March 11, 2026" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await expect(picker(page).getByRole("gridcell", { name: "Thursday, March 19, 2026" })).toBeFocused();
  await page.keyboard.press("PageDown");
  await expect(picker(page).getByRole("gridcell", { name: "Sunday, April 19, 2026" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(picker(page)).toBeHidden();
  await expect(trigger(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(picker(page).getByRole("gridcell", { name: "Wednesday, March 11, 2026" })).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/view=day&date=2026-03-12$/);
  await expect(trigger(page)).toBeFocused();
});

test("zoom steps from 5 minutes to 2 hours, stops at the ends, survives a reload and works by keyboard", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Quarter hour", start: at(WED, 9, 15), seconds: 900 }]);
  await page.goto(DAY_WED);
  const height = async () => Math.round((await box(block(page, "Quarter hour"))).height);
  const top = async () => Math.round((await box(block(page, "Quarter hour"))).y - (await box(column(page, WED))).y);
  const rows = page.getByRole("status").filter({ hasText: "Rows are" });
  await expect(rows).toHaveText("Rows are 1 hour");
  // Under 24px the block holds the minimum height and keeps its start.
  expect(await height()).toBe(24);
  expect(await top()).toBe(555);

  await ready(page);
  await zoomIn(page).focus();
  for (const [label, perMinute] of [["30 minutes", 1.6], ["15 minutes", 40 / 15], ["10 minutes", 3.2], ["5 minutes", 4.8]] as const) {
    await page.keyboard.press("Enter");
    await expect(rows).toHaveText(`Rows are ${label}`);
    await expect.poll(top).toBe(Math.round(555 * perMinute));
    expect(Math.abs((await height()) - Math.max(24, 15 * perMinute))).toBeLessThanOrEqual(1);
  }
  await expect(zoomIn(page)).toBeDisabled();
  await expect(zoomIn(page)).toBeFocused();

  await zoomOut(page).click();
  await zoomOut(page).click();
  await expect(rows).toHaveText("Rows are 15 minutes");
  // One 15-minute entry is exactly one row.
  expect(await height()).toBe(40);
  await page.reload();
  await expect(rows).toHaveText("Rows are 15 minutes");
  await expect.poll(height).toBe(40);

  for (let i = 0; i < 3; i++) await zoomOut(page).click();
  await expect(rows).toHaveText("Rows are 2 hours");
  await expect(zoomOut(page)).toBeDisabled();

  await page.getByRole("button", { name: "Calendar settings" }).click();
  await page.getByRole("radio", { name: "1 hour" }).check();
  await expect(rows).toHaveText("Rows are 1 hour");
});

test("hour lines are solid and the lines between them dashed", async ({ page }) => {
  await page.goto(WEEK);
  await expect(page.locator('[data-testid="calendar-grid-line"][data-line="hour"]')).toHaveCount(24);
  await expect(page.locator('[data-testid="calendar-grid-line"][data-line="slot"]')).toHaveCount(0);
  await ready(page);
  await zoomIn(page).click();
  const slot = page.locator('[data-testid="calendar-grid-line"][data-line="slot"]').first();
  await expect(page.locator('[data-testid="calendar-grid-line"][data-line="slot"]')).toHaveCount(24);
  await expect(slot).toHaveCSS("border-top-style", "dashed");
  await expect(page.locator('[data-testid="calendar-grid-line"][data-line="hour"]').first()).toHaveCSS("border-top-style", "solid");
});

test("back-to-back entries keep the full width; very short ones in a row stack into one box that lists them", async ({ page, db, workspace }) => {
  await seed(db, workspace, [
    { description: "First half", start: at(WED, 9), seconds: 1800 },
    { description: "Second half", start: at(WED, 9, 30), seconds: 1800 },
    { description: "Ping", start: at(WED, 14), seconds: 5 },
    { description: "Pong", start: at(WED, 14, 1), seconds: 14 },
    { description: "Peek", start: at(WED, 14, 2), seconds: 7 },
  ]);
  await page.goto(WEEK);
  const col = await box(column(page, WED));
  const [first, second] = await Promise.all(["First half", "Second half"].map((t) => box(block(page, t))));
  expect(first!.x).toBe(second!.x);
  for (const b of [first!, second!]) expect(b.width).toBeGreaterThan(col.width * 0.9);
  expect(Math.round(second!.y - first!.y)).toBe(30);

  await expect(stacks(page)).toHaveCount(1);
  await expect(stacks(page)).toContainText("3 entries");
  expect((await box(stacks(page))).height).toBeGreaterThanOrEqual(24);
  await stacks(page).click();
  const list = page.getByRole("dialog", { name: "3 entries" });
  await expect(list.getByRole("listitem")).toHaveCount(3);
  await list.getByRole("button", { name: /Pong/ }).click();
  await expect(page.getByRole("dialog", { name: "Edit entry" })).toContainText("Pong");
});

test("overlap lanes: two take half, three a third, and lanes a column can't hold fold into +N", async ({ page, db, workspace }) => {
  const four = ["Ant", "Bee", "Cat", "Dog"].map((description, i): Seed => ({ description, start: at(TUE, 9, i * 10), seconds: 3600 }));
  await seed(db, workspace, [...four, { description: "Solo", start: at(TUE, 15), seconds: 3600 }, { description: "Pair A", start: at(WED, 9), seconds: 3600 }, { description: "Pair B", start: at(WED, 9, 30), seconds: 3600 }]);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(WEEK);
  const col = await box(column(page, TUE));
  const lanes = Math.floor(col.width / 48);
  expect(lanes).toBeLessThan(4);
  await expect(column(page, TUE).getByTestId("calendar-stack")).toHaveText(new RegExp(`^\\+${4 - lanes + 1}`));
  for (const b of await column(page, TUE).getByTestId("calendar-block").all()) {
    const width = (await box(b)).width;
    if ((await b.innerText()).includes("Solo")) expect(width).toBeGreaterThan(col.width * 0.9);
    else expect(width).toBeGreaterThanOrEqual(45);
  }
  const pair = await box(block(page, "Pair A"));
  expect(Math.abs(pair.width - (await box(column(page, WED))).width / 2)).toBeLessThan(4);

  // The day view has room for all four.
  await page.goto(`/calendar?view=day&date=${TUE}`);
  await expect(page.getByTestId("calendar-block")).toHaveCount(5);
  await expect(stacks(page)).toHaveCount(0);
});

test("a dense day of fourteen entries stays in one lane, every block at least 24px tall", async ({ page, db, workspace }) => {
  await seed(db, workspace, Array.from({ length: 14 }, (_, i) => ({ description: `Task ${i + 1}`, start: at(WED, 9, i * 30), seconds: 1800 })));
  await page.goto(WEEK);
  await expect(page.getByTestId("calendar-block")).toHaveCount(14);
  const col = await box(column(page, WED));
  for (const b of await page.getByTestId("calendar-block").all()) {
    const size = await box(b);
    expect(size.height).toBeGreaterThanOrEqual(24);
    expect(size.width).toBeGreaterThan(col.width * 0.9);
  }
});

test("a range opens at its first entry, and says what is out of sight", async ({ page, db, workspace }) => {
  await seed(db, workspace, [
    { description: "Early bird", start: at(MON, 5), seconds: 3600 },
    { description: "Night owl", start: at(MON, 22), seconds: 3600 },
  ]);
  await page.goto(WEEK);
  await expect.poll(() => scroller(page).evaluate((el) => el.scrollTop)).toBe(5 * 60 - 8);
  const later = page.getByRole("button", { name: "1 later" });
  await expect(later).toBeVisible();
  await later.click();
  await expect(block(page, "Night owl")).toBeInViewport();
  const earlier = page.getByRole("button", { name: "1 earlier" });
  await earlier.click();
  await expect(block(page, "Early bird")).toBeInViewport();
});

test("a click on an empty slot adds an entry prefilled with that slot; an overlap still asks first", async ({ page, db, workspace }) => {
  await page.goto(WEEK);
  await ready(page);
  const col = await box(column(page, WED));
  await page.mouse.click(col.x + col.width / 2, col.y + 10 * 60 + 20);
  const dialog = page.getByRole("dialog", { name: "Add entry" });
  await expect(dialog.getByLabel("Date")).toHaveValue(WED);
  await expect(dialog.getByLabel("Start")).toHaveValue("10:00");
  await expect(dialog.getByLabel("End")).toHaveValue("11:00");
  await dialog.getByLabel("Description").fill("From the grid");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(block(page, "From the grid")).toContainText("1:00:00");
  expect((await db<{ started_at: Date }[]>`select started_at from time_entries where workspace_id = ${workspace.id}`)[0]!.started_at).toEqual(at(WED, 10));

  // The keyboard's way in: each day has its own "Add entry" button, starting at 9:00.
  await page.getByRole("button", { name: "Add entry on Wednesday, March 11" }).focus();
  await page.keyboard.press("Enter");
  await dialog.getByLabel("End").fill("10:30");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByTestId("entry-confirm")).toContainText("Overlaps 1 entry");
  await expect.poll(async () => (await db`select 1 from time_entries where workspace_id = ${workspace.id}`).length).toBe(1);
  await dialog.getByRole("button", { name: "Add anyway" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("calendar-block")).toHaveCount(2);
});

test("a slot in the future says so before Save", async ({ page }) => {
  await page.goto(`/calendar?view=week&date=${addDays(localDate(new Date(), timeZone), 14)}`);
  await ready(page);
  await page.getByRole("button", { name: /^Add entry on Monday/ }).focus();
  await page.keyboard.press("Enter");
  const dialog = page.getByRole("dialog", { name: "Add entry" });
  await expect(dialog).toContainText("This time is in the future.");
  // A short form of the time, as Save reads it, is warned about just the same.
  await dialog.getByLabel("Start").fill("9");
  await expect(dialog).toContainText("This time is in the future.");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("calendar-block")).toHaveCount(1);
});

test("at 375px the week is a strip of days that snaps, with today in view", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/calendar");
  const today = localDate(new Date(), timeZone);
  await expect(header(page, today)).toBeInViewport({ ratio: 0.9 });
  const col = await box(column(page, today));
  expect(col.width).toBeGreaterThan(90);
  await expect(scroller(page)).toHaveCSS("scroll-snap-type", "x mandatory");
  const rows = await Promise.all([page.getByRole("button", { name: "Week", exact: true }), trigger(page)].map(box));
  expect(rows[1]!.y).toBeGreaterThan(rows[0]!.y + rows[0]!.height - 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // Zooming keeps the days in view: the buttons sit in the stuck corner and must not scroll the strip back to Monday.
  await page.goto("/calendar?view=week&date=2026-03-13");
  await ready(page);
  await scroller(page).evaluate((el) => (el.scrollLeft = el.scrollWidth));
  const left = await scroller(page).evaluate((el) => el.scrollLeft);
  expect(left).toBeGreaterThan(0);
  // The days that scrolled past pass under the corner, not over it.
  const cornerOnTop = await scroller(page).evaluate((el) => {
    const corner = el.querySelector('[data-testid="calendar-corner"]')!;
    const { x, y } = corner.getBoundingClientRect();
    return document.elementsFromPoint(x + 4, y + 4).find((hit) => el.contains(hit)) === corner;
  });
  expect(cornerOnTop).toBe(true);
  await zoomIn(page).click();
  await expect(page.getByRole("status").filter({ hasText: "Rows are" })).toHaveText("Rows are 30 minutes");
  expect(await scroller(page).evaluate((el) => el.scrollLeft)).toBe(left);
});

test("blocks and day headers are named by what they show (axe label-content-name-mismatch)", async ({ page, db, workspace }) => {
  const site = await project(db, workspace, "Website redesign", "#2563eb");
  await seed(db, workspace, [
    { description: "Wireframes", start: at(MON, 9), seconds: 5400, project: site },
    { description: "Short one", start: at(TUE, 9), seconds: 1800, project: site },
    { description: "", start: at(WED, 9), seconds: 3600 },
  ]);
  await page.goto(WEEK);
  await expect(page.getByTestId("calendar-block")).toHaveCount(3);
  const { violations } = await new AxeBuilder({ page }).include("main").withRules(["label-content-name-mismatch", "color-contrast", "aria-allowed-attr", "aria-required-children"]).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
});
