import type { Page } from "@playwright/test";
import { addDays, localClock, localDate, startOfLocalDay } from "../../src/lib/time";
import { expect, test } from "./fixtures/account";

// Signed in as the worker's shared account in a fresh workspace (fixtures/account.ts). The server clock can't be faked,
// so dates are relative to today in the browser's zone. Honolulu is never on Monday when Kiritimati is, so "Yesterday"
// always lands in "This week" (see tracker-list.spec.ts).
const timeZone = ["UTC", "Pacific/Honolulu", "Pacific/Kiritimati"].find(
  (tz) => new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }).format(new Date()) !== "Mon",
)!;
test.use({ timezoneId: timeZone });

const bar = (page: Page) => page.getByTestId("timer-bar");
const manualMode = (page: Page) => bar(page).getByRole("button", { name: "Manual mode" });
const timerMode = (page: Page) => bar(page).getByRole("button", { name: "Timer mode" });
const field = (page: Page, name: string) => bar(page).getByLabel(name, { exact: true });
const add = (page: Page) => bar(page).getByRole("button", { name: "Add", exact: true });

const yesterday = () => addDays(localDate(new Date(), timeZone), -1);

/** Fills the times on yesterday, so what the test adds is in the past whatever the hour (a start after now is asked about, CLK-184). */
async function fillTimes(page: Page, start: string, end: string, date = yesterday()) {
  await field(page, "Date").fill(date);
  await field(page, "Start time").fill(start);
  await field(page, "End time").fill(end);
}

test("add yesterday 09:00-10:30, see it under Yesterday, and manual mode survives a reload", { tag: "@evidence:CLK-254" }, async ({ page }) => {
  await page.goto("/tracker");
  await manualMode(page).click();

  await expect(field(page, "Date")).toHaveValue(localDate(new Date(), timeZone));
  await bar(page).getByLabel("Description").fill("Client call");
  await fillTimes(page, "09:00", "10:30");
  await expect(field(page, "Duration")).toHaveValue("1:30:00");
  await add(page).click();
  await expect(page.getByTestId("timer-toast")).toHaveText("Added 1:30:00 to yesterday.");

  const day = page.getByTestId("entry-day").filter({ has: page.getByRole("heading", { name: "Yesterday" }) });
  await expect(day.getByTestId("entry-row")).toContainText("Client call");
  await expect(day.getByTestId("day-total")).toHaveText("1:30:00");
  await expect(bar(page).getByLabel("Description")).toHaveValue("");
  await expect(field(page, "Date")).toHaveValue(yesterday());

  await page.reload();
  await expect(manualMode(page)).toHaveAttribute("aria-pressed", "true");
  await expect(field(page, "Duration")).toBeVisible();
  await timerMode(page).click();
  await expect(bar(page).getByRole("button", { name: "Start" })).toBeVisible();
  await page.reload();
  await expect(timerMode(page)).toHaveAttribute("aria-pressed", "true");
});

const confirm = (page: Page) => bar(page).getByTestId("overnight-confirm");
const confirmYes = (page: Page) => confirm(page).getByRole("button", { name: "Yes, it ends the next day" });

test("an end earlier than the start asks first; yes saves 22:00-01:00 as 3h, shown with +1", async ({ page }) => {
  await page.goto("/tracker");
  await manualMode(page).click();
  await fillTimes(page, "22:00", "01:00");
  await expect(field(page, "Duration")).toHaveValue("3:00:00");
  await expect(bar(page).getByTestId("end-day-offset")).toHaveText("+1");
  await add(page).click();

  await expect(confirm(page)).toContainText("End time is before start time");
  await expect(confirm(page)).toContainText("3:00:00 long");
  await expect(page.getByTestId("entry-row")).toHaveCount(0);
  await confirmYes(page).click();

  await expect(page.getByTestId("entry-row")).toHaveCount(1);
  await expect(page.getByTestId("entry-row")).toContainText("3:00:00");
  await expect(confirm(page)).toHaveCount(0);
});

test("15:00-14:00 shows the 23:00 length, saves nothing, and never reaches the server until confirmed", async ({ page }) => {
  const posts: string[] = [];
  page.on("request", (r) => r.method() === "POST" && r.headers()["next-action"] && posts.push(r.url()));
  await page.goto("/tracker");
  await manualMode(page).click();
  await fillTimes(page, "09:00", "10:00");
  await add(page).click();
  await expect(page.getByTestId("entry-row")).toHaveCount(1);
  await expect(page.getByTestId("week-total")).toHaveText("1:00:00");
  const before = posts.length;

  await fillTimes(page, "15:00", "14:00");
  await add(page).click();
  await expect(confirm(page)).toContainText("End time is before start time");
  await expect(confirm(page)).toContainText("23:00:00 long");
  await expect(page.getByTestId("entry-row")).toHaveCount(1);
  await expect(page.getByTestId("week-total")).toHaveText("1:00:00");
  expect(posts.length).toBe(before);
});

test("Fix the times closes the question and keeps the fields; a corrected pair saves without asking", async ({ page }) => {
  await page.goto("/tracker");
  await manualMode(page).click();
  await fillTimes(page, "15:00", "14:00");
  await add(page).click();
  await confirm(page).getByRole("button", { name: "Fix the times" }).click();

  await expect(confirm(page)).toHaveCount(0);
  await expect(field(page, "End time")).toBeFocused();
  await expect(field(page, "Start time")).toHaveValue("15:00");
  await expect(field(page, "End time")).toHaveValue("14:00");
  await expect(page.getByTestId("entry-row")).toHaveCount(0);

  await field(page, "End time").fill("16:00");
  await add(page).click();
  await expect(page.getByTestId("entry-row")).toContainText("1:00:00");
  await expect(confirm(page)).toHaveCount(0);
});

test("editing a time after the question withdraws it, so an old yes can't save a new pair", async ({ page }) => {
  await page.goto("/tracker");
  await manualMode(page).click();
  await fillTimes(page, "15:00", "14:00");
  await add(page).click();
  await expect(confirm(page)).toBeVisible();
  await field(page, "End time").fill("13:00");
  await expect(confirm(page)).toHaveCount(0);
  await add(page).click();
  await expect(confirm(page)).toContainText("22:00:00 long");
  await expect(page.getByTestId("entry-row")).toHaveCount(0);
});

test("the overnight question stops a double Enter: it opens on Fix the times, and the second Enter goes back to the times", async ({ page }) => {
  const posts: string[] = [];
  page.on("request", (r) => r.method() === "POST" && r.headers()["next-action"] && posts.push(r.url()));
  await page.goto("/tracker");
  await manualMode(page).click();
  await fillTimes(page, "15:00", "14:00");
  const before = posts.length;

  await field(page, "End time").press("Enter");
  await expect(confirm(page)).toContainText("End time is before start time");
  await expect(confirm(page).getByRole("button", { name: "Fix the times" })).toBeFocused();
  await page.keyboard.press("Enter");

  await expect(confirm(page)).toHaveCount(0);
  await expect(field(page, "End time")).toBeFocused();
  await expect(field(page, "End time")).toHaveValue("14:00");
  await expect(page.getByTestId("entry-row")).toHaveCount(0);
  expect(posts.length).toBe(before);

  await field(page, "End time").press("Enter");
  await expect(confirmYes(page)).not.toBeFocused();
  await confirmYes(page).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("entry-row")).toHaveCount(1);
  await expect(page.getByTestId("entry-row")).toContainText("23:00:00");
});

test("a duration typed on purpose that crosses midnight saves without asking",async ({ page }) => {
  await page.goto("/tracker");
  await manualMode(page).click();
  await field(page, "Date").fill(yesterday());
  await field(page, "Start time").fill("22:00");
  await field(page, "Duration").fill("3h");
  await expect(field(page, "End time")).toHaveValue("01:00");
  await add(page).click();
  await expect(page.getByTestId("entry-row")).toContainText("3:00:00");
  await expect(confirm(page)).toHaveCount(0);
});

test("typing a duration moves the end time", async ({ page }) => {
  await page.goto("/tracker");
  await manualMode(page).click();
  await field(page, "Start time").fill("08:00");
  await field(page, "Duration").fill("2h15m");
  await expect(field(page, "End time")).toHaveValue("10:15");
});

test("a duration alone ends now: start and end follow it, and Add saves them without asking", async ({ page, db, workspace }) => {
  await page.goto("/tracker");
  await manualMode(page).click();
  await field(page, "Duration").selectText();
  await field(page, "Duration").pressSequentially("1:30");
  const start = await field(page, "Start time").inputValue();
  const end = await field(page, "End time").inputValue();
  const date = await field(page, "Date").inputValue();
  await add(page).click();

  await expect(page.getByTestId("entry-row")).toContainText("1:30:00");
  await expect(entryConfirm(page)).toHaveCount(0);
  const [saved] = await db<{ startedAt: Date; endedAt: Date; seconds: number; age: number }[]>`
    select started_at as "startedAt", ended_at as "endedAt", duration_seconds as seconds, extract(epoch from clock_timestamp() - ended_at)::float8 as age
    from time_entries where workspace_id = ${workspace.id}`;
  expect(saved!.seconds).toBe(5400);
  expect(saved!.age).toBeGreaterThanOrEqual(0);
  expect(saved!.age).toBeLessThan(180);
  expect([localDate(saved!.startedAt, timeZone), localClock(saved!.startedAt, timeZone), localClock(saved!.endedAt, timeZone)]).toEqual([date, start, end]);
});

test("a duration longer than the time since midnight starts yesterday, shows +1, and saves without asking", async ({ page }) => {
  const today = yesterday();
  await page.clock.setFixedTime(new Date(startOfLocalDay(today, timeZone).getTime() + 20 * 60_000));
  await page.goto("/tracker");
  await manualMode(page).click();
  await field(page, "Duration").fill("1:30");

  await expect(field(page, "Date")).toHaveValue(addDays(today, -1));
  await expect(field(page, "Start time")).toHaveValue("22:50");
  await expect(field(page, "End time")).toHaveValue("00:20");
  await expect(bar(page).getByTestId("end-day-offset")).toHaveText("+1");
  await add(page).click();
  await expect(page.getByTestId("entry-row")).toContainText("1:30:00");
  await expect(confirm(page)).toHaveCount(0);
  await expect(field(page, "Date")).toHaveValue(today);
});

test("an end and a date the user set stay put: the duration moves the start back from that end", async ({ page }) => {
  await page.goto("/tracker");
  await manualMode(page).click();
  await field(page, "Date").fill(yesterday());
  await field(page, "End time").fill("12:00");
  await field(page, "Duration").fill("45m");

  await expect(field(page, "Start time")).toHaveValue("11:15");
  await expect(field(page, "End time")).toHaveValue("12:00");
  await expect(field(page, "Date")).toHaveValue(yesterday());
  await add(page).click();
  await expect(page.getByTestId("entry-row")).toContainText("0:45:00");
});

test("an entry with no length is refused with a message and nothing is saved", async ({ page }) => {
  await page.goto("/tracker");
  await manualMode(page).click();
  await fillTimes(page, "09:00", "09:00");
  await add(page).click();
  await expect(bar(page).getByRole("alert")).toHaveText("The entry must be longer than zero.");
  await expect(page.getByTestId("entry-row")).toHaveCount(0);
});

test("a manual entry doesn't touch a running timer", async ({ page }) => {
  await page.goto("/tracker");
  await bar(page).getByPlaceholder("What are you working on?").fill("Live work");
  await bar(page).getByRole("button", { name: "Start" }).click();
  await expect(bar(page)).toHaveAttribute("data-state", "running");
  await expect(bar(page)).toHaveAttribute("aria-busy", "false");

  await manualMode(page).click();
  await bar(page).getByLabel("Description").fill("Past work");
  await fillTimes(page, "09:00", "09:45");
  await add(page).click();
  await expect(page.getByTestId("entry-row")).toContainText("0:45:00");
  await expect(bar(page)).toHaveAttribute("data-state", "running");
  await expect(bar(page).getByTestId("timer-running-strip")).toBeVisible();
  await expect(bar(page).getByText("Switch to timer mode to stop it")).toHaveCount(0);

  await timerMode(page).click();
  await expect(bar(page).getByRole("button", { name: "Stop" })).toBeVisible();
  await expect(bar(page).getByPlaceholder("What are you working on?")).toHaveValue("Live work");
});

test("manual mode with a running timer shows its elapsed time and a Stop button that stops it", async ({ page }) => {
  await page.goto("/tracker");
  await bar(page).getByPlaceholder("What are you working on?").fill("Stop me from manual");
  await bar(page).getByRole("button", { name: "Start" }).click();
  await expect(bar(page)).toHaveAttribute("data-state", "running");
  await expect(bar(page)).toHaveAttribute("aria-busy", "false");

  await manualMode(page).click();
  await expect(bar(page).getByTestId("timer-elapsed")).toHaveText(/^\d+:\d{2}:\d{2}$/);
  await expect(bar(page).getByTestId("timer-elapsed")).not.toHaveText("0:00:00");
  await expect(bar(page).getByText("Switch to timer mode to stop it")).toHaveCount(0);
  await bar(page).getByRole("button", { name: "Stop" }).click();

  await expect(bar(page)).toHaveAttribute("data-state", "idle");
  await expect(bar(page).getByRole("button", { name: "Stop" })).toHaveCount(0);
  await expect(page.getByTestId("entry-row")).toHaveCount(1);
  await expect(page.getByTestId("entry-row")).toContainText("Stop me from manual");
  await expect(manualMode(page)).toHaveAttribute("aria-pressed", "true");
});

const entryConfirm = (page: Page) => bar(page).getByTestId("entry-confirm");
const addAnyway = (page: Page) => entryConfirm(page).getByRole("button", { name: "Add anyway" });

async function addEntry(page: Page, start: string, end: string, date = yesterday()) {
  await fillTimes(page, start, end, date);
  await add(page).click();
}

test("the complaint's case: 06:00-23:30 over 8 h tracked asks first, and nothing changes until Add anyway", async ({ page }) => {
  await page.goto("/tracker");
  await manualMode(page).click();
  await addEntry(page, "08:00", "12:00");
  await expect(page.getByTestId("entry-row")).toHaveCount(1);
  await addEntry(page, "13:00", "17:00");
  await expect(page.getByTestId("entry-row")).toHaveCount(2);
  await expect(page.getByTestId("week-total")).toHaveText("8:00:00");

  await addEntry(page, "06:00", "23:30");
  await expect(entryConfirm(page)).toContainText("Overlaps 2 entries");
  await expect(page.getByTestId("entry-row")).toHaveCount(2);
  await expect(page.getByTestId("week-total")).toHaveText("8:00:00");
  await expect(field(page, "Start time")).toHaveValue("06:00");

  await addAnyway(page).click();
  await expect(page.getByTestId("entry-row")).toHaveCount(3);
  await expect(page.getByTestId("week-total")).toHaveText("25:30:00");
  await expect(entryConfirm(page)).toHaveCount(0);
});

test("the overlap question stops a double Enter, goes back to the times, and is withdrawn by an edit", async ({ page }) => {
  await page.goto("/tracker");
  await manualMode(page).click();
  await addEntry(page, "09:00", "10:00");
  await expect(page.getByTestId("entry-row")).toHaveCount(1);

  await addEntry(page, "09:30", "10:30");
  await expect(entryConfirm(page)).toContainText("Overlaps 1 entry");
  await expect(entryConfirm(page).getByRole("button", { name: "Back to the times" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(entryConfirm(page)).toHaveCount(0);
  await expect(field(page, "End time")).toBeFocused();
  await expect(field(page, "End time")).toHaveValue("10:30");
  await expect(page.getByTestId("entry-row")).toHaveCount(1);

  await add(page).click();
  await expect(entryConfirm(page)).toBeVisible();
  await field(page, "End time").fill("10:45");
  await expect(entryConfirm(page)).toHaveCount(0);
  await add(page).click();
  await expect(entryConfirm(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(entryConfirm(page)).toHaveCount(0);
  await expect(page.getByTestId("entry-row")).toHaveCount(1);
});

test("an entry that only touches another saves without asking", async ({ page }) => {
  await page.goto("/tracker");
  await manualMode(page).click();
  await addEntry(page, "09:00", "10:00");
  await expect(page.getByTestId("entry-row")).toHaveCount(1);
  await addEntry(page, "10:00", "11:00");
  await expect(page.getByTestId("entry-row")).toHaveCount(2);
  await expect(entryConfirm(page)).toHaveCount(0);
});

test("an entry that starts tomorrow asks once, then saves", async ({ page, db, workspace }) => {
  const tomorrow = addDays(localDate(new Date(), timeZone), 1);
  const saved = async () => Number((await db`select count(*)::int as n from time_entries where workspace_id = ${workspace.id}`)[0]!.n);
  await page.goto("/tracker");
  await manualMode(page).click();
  await bar(page).getByLabel("Description").fill("Planned");
  await addEntry(page, "09:00", "10:00", tomorrow);
  await expect(entryConfirm(page)).toContainText("This entry is in the future");
  await expect(entryConfirm(page)).not.toContainText("Overlaps");
  expect(await saved()).toBe(0);

  await addAnyway(page).click();
  await expect(entryConfirm(page)).toHaveCount(0);
  await expect(bar(page).getByLabel("Description")).toHaveValue("");
  expect(await saved()).toBe(1);
});

test("an overnight entry that also overlaps asks twice, and nothing is saved before the second yes", async ({ page, db, workspace }) => {
  const saved = async () => Number((await db`select count(*)::int as n from time_entries where workspace_id = ${workspace.id}`)[0]!.n);
  await page.goto("/tracker");
  await manualMode(page).click();
  await addEntry(page, "22:00", "23:00");
  await expect(page.getByTestId("entry-row")).toHaveCount(1);

  await addEntry(page, "21:00", "01:00");
  await confirmYes(page).click();
  await expect(entryConfirm(page)).toContainText("Overlaps 1 entry");
  expect(await saved()).toBe(1);
  await addAnyway(page).click();
  await expect(page.getByTestId("entry-row")).toHaveCount(2);
  expect(await saved()).toBe(2);
});
