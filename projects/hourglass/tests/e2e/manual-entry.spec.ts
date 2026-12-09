import type { Page } from "@playwright/test";
import { addDays, localDate } from "../../src/lib/time";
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

async function fillTimes(page: Page, start: string, end: string) {
  await field(page, "Start time").fill(start);
  await field(page, "End time").fill(end);
}

test("add yesterday 09:00-10:30, see it under Yesterday, and manual mode survives a reload", async ({ page }) => {
  const yesterday = addDays(localDate(new Date(), timeZone), -1);
  await page.goto("/tracker");
  await manualMode(page).click();

  await expect(field(page, "Date")).toHaveValue(localDate(new Date(), timeZone));
  await bar(page).getByLabel("Description").fill("Client call");
  await field(page, "Date").fill(yesterday);
  await fillTimes(page, "09:00", "10:30");
  await expect(field(page, "Duration")).toHaveValue("1:30:00");
  await add(page).click();

  const day = page.getByTestId("entry-day").filter({ has: page.getByRole("heading", { name: "Yesterday" }) });
  await expect(day.getByTestId("entry-row")).toContainText("Client call");
  await expect(day.getByTestId("day-total")).toHaveText("1:30:00");
  await expect(bar(page).getByLabel("Description")).toHaveValue("");
  await expect(field(page, "Date")).toHaveValue(yesterday);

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
  await expect(confirm(page)).toContainText("3:00 long");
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
  await expect(confirm(page)).toContainText("23:00 long");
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
  await expect(confirm(page)).toContainText("22:00 long");
  await expect(page.getByTestId("entry-row")).toHaveCount(0);
});

test("a duration typed on purpose that crosses midnight saves without asking", async ({ page }) => {
  await page.goto("/tracker");
  await manualMode(page).click();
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
  await expect(bar(page).getByTestId("timer-running-note")).toBeVisible();

  await timerMode(page).click();
  await expect(bar(page).getByRole("button", { name: "Stop" })).toBeVisible();
  await expect(bar(page).getByPlaceholder("What are you working on?")).toHaveValue("Live work");
});
