import type { Page, Request } from "@playwright/test";
import type postgres from "postgres";
import { addDays, localDate, startOfLocalDay, startOfWeekDate } from "../../src/lib/time";
import { expect, test, type Workspace } from "./fixtures/account";
import { serverElapsedSeconds } from "./fixtures/running-timer";

// The server's clock can't be faked, so the user lives where today isn't Monday (the week start) and "Yesterday" falls
// in "This week". Honolulu and Kiritimati are 24 hours apart, so they are never both on Monday.
function zoneNotOnMonday(now: Date): string {
  const zone = ["UTC", "Pacific/Honolulu", "Pacific/Kiritimati"].find(
    (timeZone) => new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short" }).format(now) !== "Mon",
  );
  if (!zone) throw new Error("no zone off Monday");
  return zone;
}
const timeZone = zoneNotOnMonday(new Date());
test.use({ timezoneId: timeZone });

type Seed = { start: Date; seconds: number | null; description?: string; billable?: boolean };

/** Inserts entries for the test's own user in its fresh workspace (see fixtures/account.ts). */
async function seed(sql: postgres.Sql, workspace: Workspace, entries: Seed[]) {
  const rows = entries.map((e) => ({
    workspace_id: workspace.id,
    user_id: workspace.userId,
    description: e.description ?? "",
    billable: e.billable ?? false,
    started_at: e.start,
    ended_at: e.seconds === null ? null : new Date(e.start.getTime() + e.seconds * 1000),
    duration_seconds: e.seconds,
  }));
  await sql`insert into time_entries ${sql(rows)}`;
}

const at = (date: string, hour: number, minute = 0) => new Date(startOfLocalDay(date, timeZone).getTime() + (hour * 60 + minute) * 60_000);

test("entries are grouped by week and day with exact totals; a running timer is not listed", async ({ page, db, workspace }) => {
  const today = localDate(new Date(), timeZone);
  const yesterday = addDays(today, -1);
  await seed(db, workspace, [
    { start: at(today, 12), seconds: 3600, description: "Client call", billable: true },
    { start: at(yesterday, 10), seconds: 1800, description: "Code review" },
    { start: at(yesterday, 14), seconds: 900 },
    { start: new Date(Date.now() - 600_000), seconds: null, description: "Running now" },
  ]);
  await page.goto("/tracker");

  const week = page.getByTestId("entry-week").first();
  await expect(week.getByRole("heading", { level: 2 })).toHaveText("This week");
  await expect(week.getByTestId("week-total")).toHaveText("1:45:00");

  const days = week.getByTestId("entry-day");
  await expect(days).toHaveCount(2);
  await expect(days.nth(0).getByRole("heading", { level: 3 })).toHaveText("Today");
  await expect(days.nth(0).getByTestId("day-total")).toHaveText("1:00:00");
  await expect(days.nth(1).getByRole("heading", { level: 3 })).toHaveText("Yesterday");
  await expect(days.nth(1).getByTestId("day-total")).toHaveText("0:45:00");

  const call = days.nth(0).getByTestId("entry-row");
  await expect(call).toContainText("Client call");
  await expect(call).toContainText("12:00 PM – 1:00 PM");
  await expect(call.getByLabel("Billable")).toHaveText("$");
  await expect(days.nth(1).getByTestId("entry-row").nth(0)).toContainText("(no description)");
  await expect(page.getByText("Running now")).toHaveCount(0);
});

test("Load more brings in the next two older weeks", async ({ page, db, workspace }) => {
  const thisWeek = startOfWeekDate(localDate(new Date(), timeZone), 1);
  await seed(db, workspace, [
    { start: at(thisWeek, 9), seconds: 600 },
    { start: at(addDays(thisWeek, -8), 9), seconds: 1200, description: "Two weeks back" },
    { start: at(addDays(thisWeek, -21), 23), seconds: 7200, description: "Three weeks back" },
  ]);
  await page.goto("/tracker");
  await expect(page.getByTestId("entry-week")).toHaveCount(1);
  await expect(page.getByText("Two weeks back")).toHaveCount(0);

  const action = page.waitForRequest((r) => r.method() === "POST" && r.headers()["next-action"] !== undefined);
  await page.getByRole("button", { name: "Load more" }).click();
  await expect(page.getByTestId("entry-week")).toHaveCount(3);
  const real = await action;
  for (const forged of ["2026-13-01", "2026-02-31", "garbage", ""]) {
    const res = await page.request.post(real.url(), { headers: { ...real.headers(), "content-type": "text/plain;charset=UTF-8" }, data: JSON.stringify([forged]) });
    expect(res.status(), `forged week ${JSON.stringify(forged)}`).toBe(200);
    expect(await res.text()).toContain('"code":"invalid"');
  }
  await expect(page.getByText("Two weeks back")).toBeVisible();
  const lastRow = page.getByTestId("entry-row").filter({ hasText: "Three weeks back" });
  await expect(lastRow).toContainText("11:00 PM – 1:00 AM+1");
  await expect(page.getByTestId("week-total")).toHaveText(["0:10:00", "0:20:00", "2:00:00"]);
  await expect(page.getByRole("button", { name: "Load more" })).toHaveCount(0);
  await expect(page.getByTestId("entry-list-end")).toHaveText("No older entries.");
});

test("a brand-new workspace shows the empty state", async ({ page }) => {
  await page.goto("/tracker");
  await expect(page.getByTestId("entry-list-empty")).toContainText("No time tracked yet");
  await expect(page.getByTestId("entry-list-empty")).toContainText("Start the timer above, or switch to manual mode to add a past entry.");
  await expect(page.getByRole("button", { name: "Load more" })).toHaveCount(0);
});

test("a brand-new workspace swaps the empty copy while the timer runs, on reload, and after Stop", async ({ page, db, workspace }) => {
  await page.goto("/tracker");
  const card = page.getByTestId("entry-list-empty");
  await expect(card).toContainText("No time tracked yet");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByRole("button", { name: "Stop" })).toBeEnabled();
  await expect(card).toContainText("Your timer is running");
  await expect(card).toContainText("The entry appears here when you stop it.");
  await expect(page.getByText("No time tracked yet")).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("button", { name: "Stop" })).toBeEnabled();
  await expect(card).toContainText("Your timer is running");
  await expect(page.getByText("No time tracked yet")).toHaveCount(0);
  // A timer stopped under a second is discarded, so let it run past one second to get an entry.
  await expect.poll(() => serverElapsedSeconds(db, workspace.userId)).toBeGreaterThanOrEqual(1);
  await page.evaluate(() => {
    const w = window as unknown as { __emptyCopySeen: boolean };
    w.__emptyCopySeen = false;
    new MutationObserver(() => {
      if (document.body.innerText.includes("No time tracked yet")) w.__emptyCopySeen = true;
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByTestId("entry-row")).toHaveCount(1);
  await expect(card).toHaveCount(0);
  expect(await page.evaluate(() => (window as unknown as { __emptyCopySeen: boolean }).__emptyCopySeen), "the idle empty copy never shows between Stop and the new entry").toBe(false);
});

test("a timer that has not run a second is discarded: the card goes back to the idle empty copy", async ({ page, db, workspace }) => {
  // The server truncates start and stop to whole seconds and discards when start >= stop. A start in the future makes that certain, whatever the clock does.
  await db`insert into time_entries (workspace_id, user_id, description, billable, started_at) values (${workspace.id}, ${workspace.userId}, '', false, now() + interval '1 hour')`;
  await page.goto("/tracker");
  await expect(page.getByTestId("entry-list-empty")).toContainText("Your timer is running");
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(page.getByTestId("entry-list-empty")).toContainText("No time tracked yet");
  await expect(page.getByTestId("entry-row")).toHaveCount(0);
});

test("a timer stopped in another tab: the card never shows the idle copy before the entry", async ({ page, context, db, workspace }) => {
  await page.goto("/tracker");
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByRole("button", { name: "Stop" })).toBeEnabled();
  const other = await context.newPage();
  await other.goto("/tracker");
  await expect(other.getByRole("button", { name: "Stop" })).toBeEnabled();
  await page.evaluate(() => {
    const w = window as unknown as { __emptyCopySeen: boolean };
    w.__emptyCopySeen = false;
    new MutationObserver(() => {
      if (document.body.innerText.includes("No time tracked yet")) w.__emptyCopySeen = true;
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  // The timer must run past one second before the other tab stops it, or the stop discards it.
  await expect.poll(() => serverElapsedSeconds(db, workspace.userId)).toBeGreaterThanOrEqual(1);
  await other.getByRole("button", { name: "Stop" }).click();
  await expect(other.getByTestId("entry-row")).toHaveCount(1);
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(page.getByTestId("entry-row")).toHaveCount(1);
  expect(await page.evaluate(() => (window as unknown as { __emptyCopySeen: boolean }).__emptyCopySeen)).toBe(false);
});

const emptyCard = (page: Page) => page.getByTestId("entry-list-empty");
const nothingLately = (page: Page) => page.getByText("Nothing tracked in the last two weeks.");

/** Leaves the tracker and comes back through the sidebar links, so the page is not reloaded. */
async function awayAndBack(page: Page) {
  const sidebar = page.getByTestId("sidebar");
  await sidebar.getByRole("link", { name: "Reports" }).click();
  await expect(page).toHaveURL(/\/reports\/summary/);
  await sidebar.getByRole("link", { name: "Time tracker" }).click();
  await expect(page).toHaveURL(/\/tracker$/);
}

/** Adds 09:00–10:00, `days` days back, through the timer bar in manual mode. */
async function addDaysBack(page: Page, days: number) {
  const bar = page.getByTestId("timer-bar");
  const manual = bar.getByRole("button", { name: "Manual mode" });
  if ((await manual.getAttribute("aria-pressed")) !== "true") await manual.click();
  await bar.getByLabel("Date", { exact: true }).fill(addDays(localDate(new Date(), timeZone), -days));
  await bar.getByLabel("Start time", { exact: true }).fill("09:00");
  await bar.getByLabel("End time", { exact: true }).fill("10:00");
  await bar.getByRole("button", { name: "Add", exact: true }).click();
}

test("a refused Start leaves the empty card as it was: it never says a timer runs", async ({ page }) => {
  await page.goto("/tracker");
  await expect(emptyCard(page)).toContainText("No time tracked yet");
  await page.getByPlaceholder("What are you working on?").fill("Bad \u0001 text");
  await page.evaluate(() => {
    const w = window as unknown as { __runningCopySeen: boolean };
    w.__runningCopySeen = false;
    new MutationObserver(() => {
      if (document.body.innerText.includes("Your timer is running")) w.__runningCopySeen = true;
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });
  await page.getByRole("button", { name: "Start", exact: true }).click();
  await expect(page.getByTestId("timer-toast")).toHaveText("Remove the control characters and try again.");
  await expect(page.getByRole("button", { name: "Start", exact: true })).toBeEnabled();
  await expect(emptyCard(page)).toContainText("No time tracked yet");
  expect(await page.evaluate(() => (window as unknown as { __runningCopySeen: boolean }).__runningCopySeen), "the running copy never shows for a refused Start").toBe(false);
  await awayAndBack(page);
  await expect(emptyCard(page)).toContainText("No time tracked yet");
});

test("an entry added more than two weeks back to an empty tracker is not called no history", async ({ page }) => {
  await page.goto("/tracker");
  await expect(emptyCard(page)).toContainText("No time tracked yet");
  await addDaysBack(page, 30);

  await expect(nothingLately(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Load more" })).toBeVisible();
  await expect(emptyCard(page)).toHaveCount(0);
  await awayAndBack(page);
  await expect(nothingLately(page)).toBeVisible();
  await expect(emptyCard(page)).toHaveCount(0);
});

async function deleteRow(page: Page, text: string) {
  await page.getByTestId("entry-row").filter({ hasText: text }).getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
}

const undo = (page: Page) => page.getByRole("button", { name: "Undo" }).click();

/** A row leaves the list before the server answers, so wait for the delete itself before navigating. */
const deleted = (db: postgres.Sql, workspace: Workspace, description: string) =>
  expect.poll(async () => (await db`select id from time_entries where workspace_id = ${workspace.id} and description = ${description}`).length).toBe(0);

test("deleting the only entry, and undoing that, keeps the empty card true", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ start: at(localDate(new Date(), timeZone), 0), seconds: 600, description: "Only one" }]);
  await page.goto("/tracker");

  await deleteRow(page, "Only one");
  await expect(emptyCard(page)).toContainText("No time tracked yet");
  await undo(page);
  await expect(page.getByTestId("entry-row")).toContainText("Only one");
  await expect(emptyCard(page)).toHaveCount(0);

  await deleteRow(page, "Only one");
  await expect(emptyCard(page)).toContainText("No time tracked yet");
  await deleted(db, workspace, "Only one");
  await awayAndBack(page);
  await expect(emptyCard(page)).toContainText("No time tracked yet");
});

test("deleting the last recent entry, and undoing that, still offers the older ones", async ({ page, db, workspace }) => {
  const today = localDate(new Date(), timeZone);
  await seed(db, workspace, [
    { start: at(today, 0), seconds: 600, description: "Recent one" },
    { start: at(addDays(today, -30), 9), seconds: 600, description: "Old one" },
  ]);
  await page.goto("/tracker");

  await deleteRow(page, "Recent one");
  await expect(nothingLately(page)).toBeVisible();
  await expect(page.getByRole("button", { name: "Load more" })).toBeVisible();
  await undo(page);
  await expect(page.getByTestId("entry-row")).toContainText("Recent one");
  await expect(nothingLately(page)).toHaveCount(0);

  await deleteRow(page, "Recent one");
  await expect(nothingLately(page)).toBeVisible();
  await deleted(db, workspace, "Recent one");
  await awayAndBack(page);
  await expect(nothingLately(page)).toBeVisible();
  await expect(emptyCard(page)).toHaveCount(0);
});

async function moveRow(page: Page, text: string, date: string) {
  await page.getByTestId("entry-row").filter({ hasText: text }).getByTitle("Edit start, end and date").click();
  const editor = page.getByRole("dialog", { name: "Edit time" });
  await editor.getByLabel("Date").fill(date);
  await editor.getByRole("button", { name: "Save" }).click();
  await expect(editor).toHaveCount(0);
}

test("moving the last recent entry far back, and back again, keeps the end of the list true", async ({ page, db, workspace }) => {
  const today = localDate(new Date(), timeZone);
  await seed(db, workspace, [{ start: at(today, 0), seconds: 600, description: "Movable" }]);
  await page.goto("/tracker");
  await expect(page.getByTestId("entry-list-end")).toBeVisible();

  await moveRow(page, "Movable", addDays(today, -30));
  await expect(page.getByRole("button", { name: "Load more" })).toBeVisible();
  await expect(page.getByTestId("entry-list-end")).toHaveCount(0);
  await moveRow(page, "Movable", today);
  await expect(page.getByTestId("entry-list-end")).toBeVisible();
  await expect(page.getByRole("button", { name: "Load more" })).toHaveCount(0);

  await moveRow(page, "Movable", addDays(today, -30));
  await expect(page.getByRole("button", { name: "Load more" })).toBeVisible();
  await awayAndBack(page);
  await expect(nothingLately(page)).toBeVisible();
  await expect(emptyCard(page)).toHaveCount(0);
});

test("after Load more reached the end and its only entry is deleted, an older entry added then is offered again", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ start: at(addDays(localDate(new Date(), timeZone), -20), 9), seconds: 600, description: "Loaded one" }]);
  await page.goto("/tracker");
  const loadMore = page.getByRole("button", { name: "Load more" });
  await loadMore.click();
  await expect(page.getByTestId("entry-list-end")).toBeVisible();
  await deleteRow(page, "Loaded one");
  await expect(emptyCard(page)).toContainText("No time tracked yet");
  await deleted(db, workspace, "Loaded one");

  await addDaysBack(page, 30);
  await expect(nothingLately(page)).toBeVisible();
  await expect(emptyCard(page)).toHaveCount(0);
  // The list keeps what it had loaded (CLK-366), so one more step reaches the entry.
  await loadMore.click();
  await expect(page.getByTestId("entry-row")).toContainText("9:00 AM – 10:00 AM");
  await expect(page.getByTestId("entry-list-end")).toBeVisible();
});

test("Load more that finds nothing left ends the list, even when the page was served with older entries", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ start: at(addDays(localDate(new Date(), timeZone), -20), 9), seconds: 600, description: "Gone elsewhere" }]);
  await page.goto("/tracker");
  await expect(nothingLately(page)).toBeVisible();
  await db`delete from time_entries where workspace_id = ${workspace.id}`;
  await page.getByRole("button", { name: "Load more" }).click();
  await expect(emptyCard(page)).toContainText("No time tracked yet");
  await expect(page.getByRole("button", { name: "Load more" })).toHaveCount(0);

  // The range that answer found empty must not be claimed once an entry in it has been added.
  await addDaysBack(page, 30);
  await expect(nothingLately(page)).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: /^Nothing tracked .+\.$/ })).toHaveCount(0);
});

const loadMoreButton = (page: Page) => page.getByRole("button", { name: "Load more" });
const emptyRangeLine = (page: Page) => page.getByRole("status").filter({ hasText: /^Nothing tracked .+\.$/ });
const rows = (page: Page) => page.getByTestId("entry-row");
const daysBack = (days: number, hour = 9) => at(addDays(localDate(new Date(), timeZone), -days), hour);

/** Marks the document, so a later check can tell that nothing reloaded it. */
const markDocument = (page: Page) => page.evaluate(() => Object.assign(window, { __sameDocument: true }));
const sameDocument = (page: Page) => page.evaluate(() => "__sameDocument" in window);

/** What coming back to a tab does. */
async function focusTab(page: Page) {
  await page.bringToFront();
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
}

test("after Load more reached the end, an entry added then is listed, or Load more comes back for it", async ({ page, db, workspace }) => {
  await seed(db, workspace, [
    { start: daysBack(1), seconds: 600 },
    { start: daysBack(20), seconds: 600 },
  ]);
  await page.goto("/tracker");
  await loadMoreButton(page).click();
  await expect(page.getByTestId("entry-list-end")).toBeVisible();
  await expect(rows(page)).toHaveCount(2);

  // Older than every row shown, inside what Load more has already read.
  await addDaysBack(page, 21);
  await expect(rows(page)).toHaveCount(3);
  await expect(page.getByTestId("entry-list-end")).toBeVisible();

  // Older than what Load more has read.
  await addDaysBack(page, 30);
  await expect(loadMoreButton(page)).toBeVisible();
  await expect(page.getByTestId("entry-list-end")).toHaveCount(0);
  await loadMoreButton(page).click();
  await expect(rows(page)).toHaveCount(4);
  await expect(page.getByTestId("entry-list-end")).toBeVisible();
});

test("an empty tracker lists an entry added in another tab when the tab gets focus, without a reload", async ({ page, context }) => {
  await page.goto("/tracker");
  await expect(emptyCard(page)).toContainText("No time tracked yet");
  await markDocument(page);
  const other = await context.newPage();
  await other.goto("/tracker");
  await addDaysBack(other, 1);
  await expect(rows(other)).toHaveCount(1);

  await focusTab(page);
  await expect(rows(page)).toHaveCount(1);
  await expect(emptyCard(page)).toHaveCount(0);
  expect(await sameDocument(page)).toBe(true);
});

test("an entry added inside a range the list had called empty is listed and the line goes", async ({ page, db, workspace }) => {
  await seed(db, workspace, [
    { start: daysBack(1), seconds: 600 },
    { start: daysBack(60), seconds: 600 },
  ]);
  await page.goto("/tracker");
  await loadMoreButton(page).click();
  await expect(emptyRangeLine(page)).toBeVisible();
  await markDocument(page);

  await addDaysBack(page, 20);
  await expect(rows(page)).toHaveCount(2);
  await expect(emptyRangeLine(page)).toHaveCount(0);
  await expect(loadMoreButton(page)).toBeVisible();
  expect(await sameDocument(page)).toBe(true);
});

/** Six clicks reach at least 91 days back, whatever the weekday. */
async function loadToNinetyDays(page: Page) {
  for (let click = 0; click < 6; click++) await loadMoreButton(page).click();
  await expect(page.getByTestId("entry-list-end")).toBeVisible();
}

test("an entry added between two loaded ones is listed without a reload", async ({ page, db, workspace }) => {
  await seed(
    db,
    workspace,
    [1, 35, 90].map((days) => ({ start: daysBack(days), seconds: 600 })),
  );
  await page.goto("/tracker");
  await loadToNinetyDays(page);
  await expect(rows(page)).toHaveCount(3);
  await markDocument(page);

  await addDaysBack(page, 50);
  await expect(rows(page)).toHaveCount(4);
  await expect(emptyRangeLine(page)).toHaveCount(0);
  await expect(page.getByTestId("entry-list-end")).toBeVisible();
  expect(await sameDocument(page)).toBe(true);
});

test("reading the loaded list again keeps every row once and leaves the scroll where it was", async ({ page, db, workspace }) => {
  await seed(
    db,
    workspace,
    Array.from({ length: 40 }, (_, i) => ({ start: daysBack(i < 20 ? 1 : 20, 1 + (i % 20)), seconds: 60, description: `Row ${i}` })),
  );
  await page.goto("/tracker");
  await loadMoreButton(page).click();
  await expect(rows(page)).toHaveCount(40);
  const lowest = rows(page).filter({ has: page.getByText("Row 20", { exact: true }) });
  await page.getByTestId("entry-list-end").scrollIntoViewIfNeeded();
  const top = async () => (await lowest.boundingBox())?.y;
  const before = await top();

  // Added elsewhere, below every row on screen: it shows that the list was read again.
  await seed(db, workspace, [{ start: daysBack(20, 0), seconds: 60, description: "From elsewhere" }]);
  await focusTab(page);
  await expect(rows(page)).toHaveCount(41);
  expect(await top()).toBe(before);
});

test("the tab getting focus while Load more is on its way does not take its rows back", async ({ page, db, workspace }) => {
  await seed(db, workspace, [
    { start: daysBack(1), seconds: 600 },
    { start: daysBack(20), seconds: 600 },
  ]);
  await page.goto("/tracker");
  let send = () => {};
  const held = new Promise<void>((resolve) => (send = resolve));
  let posts = 0;
  await page.route("**/tracker", async (route) => {
    if (route.request().method() === "POST" && posts++ === 0) await held;
    await route.fallback();
  });
  await loadMoreButton(page).click();
  await expect.poll(() => posts).toBe(1);
  // Added elsewhere, so the read that follows the focus is visible when it lands.
  await seed(db, workspace, [{ start: daysBack(1, 11), seconds: 600 }]);
  await focusTab(page);
  send();
  await expect(rows(page)).toHaveCount(3);
  await expect(page.getByTestId("entry-list-end")).toBeVisible();
});

/** The browser's own reads of the list: a server action whose one argument is a date. */
const isListRead = (r: Request) => r.method() === "POST" && /^\["\d{4}-\d{2}-\d{2}"\]$/.test(r.postData() ?? "");

test("when the read after a write fails, the new entry is listed all the same", async ({ page, db, workspace }) => {
  await seed(db, workspace, [
    { start: daysBack(2), seconds: 600 },
    { start: daysBack(20), seconds: 600 },
  ]);
  await page.goto("/tracker");
  await loadMoreButton(page).click();
  await expect(rows(page)).toHaveCount(2);
  let failed = 0;
  await page.route("**/tracker", (route) => (isListRead(route.request()) && ++failed ? route.abort() : route.fallback()));

  await addDaysBack(page, 1);
  await expect.poll(() => failed).toBeGreaterThan(0);
  await expect(rows(page)).toHaveCount(3);
});

test("after the session moved to another workspace, a focus and Load more leave this list as it was", async ({ page, db, workspace }) => {
  await seed(db, workspace, [
    { start: daysBack(1), seconds: 600, description: "Here" },
    { start: daysBack(20), seconds: 600, description: "Here, older" },
  ]);
  await page.goto("/tracker");
  await page.waitForLoadState("networkidle"); // hydrated: the list hears the focus
  await expect(rows(page)).toHaveCount(1);
  // What switching workspace in another tab does.
  const [other] = await db<{ id: string }[]>`insert into workspaces (name) values (${`Other ${workspace.id.slice(0, 8)}`}) returning id`;
  await db`insert into workspace_members (workspace_id, user_id, role) values (${other!.id}, ${workspace.userId}, 'owner')`;
  await db`update session set active_workspace_id = ${other!.id} where user_id = ${workspace.userId}`;
  await seed(db, { ...workspace, id: other!.id }, [{ start: daysBack(1), seconds: 600, description: "Elsewhere" }]);

  const answered = () => page.waitForResponse((r) => isListRead(r.request()));
  for (const read of [() => focusTab(page), () => loadMoreButton(page).click()]) {
    const response = answered();
    await read();
    await response;
    // eslint-disable-next-line no-restricted-properties -- proves the list stayed as it was: an absent change has no state to wait for
    await page.waitForTimeout(1_000);
    await expect(loadMoreButton(page)).toBeEnabled();
    await expect(rows(page)).toHaveCount(1);
    await expect(rows(page)).toContainText("Here");
  }
});

test("500 entries in one week render, with the week total equal to the sum of the rows", async ({ page, db, workspace }) => {
  const thisWeek = startOfWeekDate(localDate(new Date(), timeZone), 1);
  await seed(
    db,
    workspace,
    Array.from({ length: 500 }, (_, i) => ({ start: at(addDays(thisWeek, i % 7), 1 + Math.floor(i / 7) / 4), seconds: 60, description: `Task ${i}` })),
  );
  const started = Date.now();
  await page.goto("/tracker");
  await expect(page.getByTestId("entry-row")).toHaveCount(500);
  console.log(`500 entries: page loaded and all rows rendered in ${Date.now() - started} ms`);
  await expect(page.getByTestId("week-total").first()).toHaveText("8:20:00");
  await expect(page.getByTestId("entry-day")).toHaveCount(7);
});

test("changing the week start moves an entry between This week and Last week", async ({ page, db, workspace }) => {
  const today = localDate(new Date(), timeZone);
  const sundayToday = startOfWeekDate(today, 0) === today;
  // Off Sunday, last Sunday is "Last week" under Monday and "This week" under Sunday. On a Sunday, the Monday before is
  // "This week" under Monday and "Last week" under Saturday.
  const day = sundayToday ? addDays(today, -6) : startOfWeekDate(today, 0);
  const [before, chosen, after] = sundayToday ? ["This week", "saturday", "Last week"] : ["Last week", "sunday", "This week"];
  await seed(db, workspace, [{ start: at(day, 12), seconds: 600, description: "Weekend work" }]);
  await page.goto("/tracker");
  const week = page.getByTestId("entry-week").filter({ hasText: "Weekend work" });
  await expect(week.getByRole("heading", { level: 2 })).toHaveText(before);

  await page.getByLabel("Account menu").click();
  await page.locator('a[href="/profile"]').click();
  await page.getByLabel("Week starts on").selectOption(chosen);
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(page.getByRole("status")).toHaveText("Profile saved.");

  await page.getByRole("link", { name: "Time tracker" }).click();
  await expect(week.getByRole("heading", { level: 2 })).toHaveText(after);
});
