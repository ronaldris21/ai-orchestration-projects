import { formatInTimeZone } from "date-fns-tz";
import type { Page } from "@playwright/test";
import type postgres from "postgres";
import { addDays, localDate, startOfLocalDay, startOfWeekDate } from "../../src/lib/time";
import { expect, test, type Workspace } from "./fixtures/account";

// CLK-28: the weekly timesheet. Every test works on last week, so no seeded or typed entry is ever later than now.
const timeZone = "America/New_York";
test.use({ timezoneId: timeZone });

const monday = () => addDays(startOfWeekDate(localDate(new Date(), timeZone), 1), -7);
const day = (offset: number) => addDays(monday(), offset);
const heading = (date: string) => formatInTimeZone(new Date(`${date}T12:00:00Z`), "UTC", "EEE, MMM d");
const week = () => `/timesheet?week=${monday()}`;

async function project(db: postgres.Sql, workspace: Workspace, name: string): Promise<string> {
  const [p] = await db<{ id: string }[]>`insert into projects (workspace_id, name, color) values (${workspace.id}, ${name}, '#2563eb') returning id`;
  return p!.id;
}

async function seed(db: postgres.Sql, workspace: Workspace, projectId: string, date: string, hour: number, seconds: number, description = "") {
  const start = new Date(startOfLocalDay(date, timeZone).getTime() + hour * 3_600_000);
  await db`insert into time_entries (workspace_id, user_id, project_id, description, started_at, ended_at, duration_seconds)
    values (${workspace.id}, ${workspace.userId}, ${projectId}, ${description}, ${start}, ${new Date(start.getTime() + seconds * 1000)}, ${seconds})`;
}

const stored = (db: postgres.Sql, workspace: Workspace) =>
  db<{ started_at: Date; duration_seconds: number }[]>`select started_at, duration_seconds from time_entries where workspace_id = ${workspace.id} order by started_at`;

const cell = (page: Page, row: string, offset: number) => page.getByRole("textbox", { name: `${row}, ${heading(day(offset))}` });
const total = (page: Page) => page.getByTestId("timesheet-total");

async function type(page: Page, row: string, offset: number, value: string) {
  await cell(page, row, offset).fill(value);
  await cell(page, row, offset).press("Tab");
}

test("add a row, type two days, and the totals, a reload and the tracker agree", async ({ page, db, workspace }) => {
  await project(db, workspace, "Website redesign");
  await page.goto("/tracker");
  await page.getByRole("link", { name: "Timesheet" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Timesheet" })).toBeVisible();
  await page.goto(week());
  await expect(page.getByTestId("timesheet-empty")).toBeVisible();

  await page.getByRole("button", { name: "Add row" }).click();
  await page.getByRole("option", { name: "Website redesign" }).click();
  await type(page, "Website redesign", 0, "2");
  await expect(cell(page, "Website redesign", 0)).toHaveValue("2:00");
  await type(page, "Website redesign", 1, "1:30");
  await expect(total(page)).toHaveText("3:30");
  await expect(page.getByTestId("timesheet-row-total")).toHaveText("3:30");
  await expect(page.getByTestId("timesheet-day-total").nth(0)).toHaveText("2:00");

  await page.reload();
  await expect(cell(page, "Website redesign", 0)).toHaveValue("2:00");
  await expect(cell(page, "Website redesign", 1)).toHaveValue("1:30");
  await expect(total(page)).toHaveText("3:30");
  expect((await stored(db, workspace)).map((e) => [e.started_at.getTime(), e.duration_seconds])).toEqual([
    [startOfLocalDay(day(0), timeZone).getTime() + 9 * 3_600_000, 7200],
    [startOfLocalDay(day(1), timeZone).getTime() + 9 * 3_600_000, 5400],
  ]);

  await page.goto("/tracker");
  await expect(page.getByTestId("entry-row")).toHaveCount(2);

  await page.goto(`/reports/summary?from=${day(0)}&to=${day(6)}&group=project`);
  await expect(page.getByTestId("summary-total")).toContainText("3:30");
});

test("arrows and Enter move between cells like a spreadsheet, and each cell saves when left", async ({ page, db, workspace }) => {
  const a = await project(db, workspace, "Alpha");
  const b = await project(db, workspace, "Beta");
  await seed(db, workspace, a, day(2), 9, 3600);
  await seed(db, workspace, b, day(2), 11, 3600);
  await page.goto(week());

  await cell(page, "Alpha", 0).click();
  await page.keyboard.press("Shift+ArrowRight");
  await expect(cell(page, "Alpha", 0)).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(cell(page, "Alpha", 1)).toBeFocused();
  await page.keyboard.type("45m");
  await page.keyboard.press("Enter");
  await expect(cell(page, "Beta", 1)).toBeFocused();
  await expect(cell(page, "Alpha", 1)).toHaveValue("0:45");
  await page.keyboard.press("ArrowUp");
  await expect(cell(page, "Alpha", 1)).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(cell(page, "Alpha", 0)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(cell(page, "Alpha", 1)).toBeFocused();

  // Escape puts the saved value back and saves nothing.
  await page.keyboard.type("9");
  await page.keyboard.press("Escape");
  await expect(cell(page, "Alpha", 1)).toHaveValue("0:45");
  await expect(total(page)).toHaveText("2:45");
});

test("a cell with several entries takes a larger value as one more entry and refuses a smaller one", async ({ page, db, workspace }) => {
  const a = await project(db, workspace, "Alpha");
  await seed(db, workspace, a, day(0), 9, 3600);
  await seed(db, workspace, a, day(0), 13, 3600);
  await page.goto(week());

  await type(page, "Alpha", 0, "1");
  await expect(page.getByTestId("timesheet-cell-error")).toHaveText("This day has 2 entries, so edit them in the tracker.");
  await expect(cell(page, "Alpha", 0)).toHaveValue("2:00");
  expect(await stored(db, workspace)).toHaveLength(2);

  await type(page, "Alpha", 0, "3");
  await expect(cell(page, "Alpha", 0)).toHaveValue("3:00");
  await expect(total(page)).toHaveText("3:00");
  expect(await stored(db, workspace)).toHaveLength(3);
});

test("a value that isn't a duration stays in the cell with the reason", async ({ page, db, workspace }) => {
  const a = await project(db, workspace, "Alpha");
  await seed(db, workspace, a, day(0), 9, 3600);
  await page.goto(week());
  await type(page, "Alpha", 1, "soon");
  await expect(page.getByTestId("timesheet-cell-error")).toHaveText("Use a format like 1:30, 1h 30m, 90m or 1.5.");
  await expect(cell(page, "Alpha", 1)).toHaveValue("soon");
  await expect(cell(page, "Alpha", 1)).toHaveAttribute("aria-invalid", "true");
});

test("clearing a cell deletes its entry, keeps the row, and Undo brings it back", async ({ page, db, workspace }) => {
  const a = await project(db, workspace, "Alpha");
  await seed(db, workspace, a, day(0), 9, 3600, "Wireframes");
  await page.goto(week());

  await type(page, "Alpha", 0, "");
  await expect(page.getByTestId("entry-toast")).toContainText("Time cleared.");
  await expect(total(page)).toHaveText("0:00");
  await expect(page.getByTestId("timesheet-row")).toHaveCount(1);
  expect(await stored(db, workspace)).toHaveLength(0);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(cell(page, "Alpha", 0)).toHaveValue("1:00");
  expect(await stored(db, workspace)).toHaveLength(1);
});

test("a change that overlaps another entry asks first: Cancel keeps the old value, Save anyway saves", async ({ page, db, workspace }) => {
  const a = await project(db, workspace, "Alpha");
  const b = await project(db, workspace, "Beta");
  await seed(db, workspace, a, day(0), 9, 3600);
  await seed(db, workspace, b, day(0), 10, 3600, "Client call");
  await page.goto(week());

  await type(page, "Alpha", 0, "3");
  const question = page.getByTestId("entry-confirm");
  await expect(question).toContainText("Overlaps 1 entry");
  await expect(question).toContainText("Client call");
  await question.getByRole("button", { name: "Cancel" }).click();
  await expect(cell(page, "Alpha", 0)).toHaveValue("1:00");
  expect((await stored(db, workspace)).map((e) => e.duration_seconds)).toEqual([3600, 3600]);

  await type(page, "Alpha", 0, "3");
  await question.getByRole("button", { name: "Save anyway" }).click();
  await expect(cell(page, "Alpha", 0)).toBeFocused();
  await expect(cell(page, "Alpha", 0)).toHaveValue("3:00");
  expect((await stored(db, workspace)).map((e) => e.duration_seconds)).toEqual([10800, 3600]);
});

test("a question that arrives while the next cell is being typed in leaves the typing alone", async ({ page, db, workspace }) => {
  const a = await project(db, workspace, "Alpha");
  const b = await project(db, workspace, "Beta");
  await seed(db, workspace, a, day(0), 9, 3600);
  await seed(db, workspace, b, day(0), 10, 3600);
  await page.goto(week());

  // The save is held until the next cell has half a value in it.
  let release!: () => void;
  const typed = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/timesheet?**", async (route) => {
    if (route.request().method() === "POST") await typed;
    await route.continue();
  });
  await type(page, "Alpha", 0, "3");
  await expect(cell(page, "Alpha", 1)).toBeFocused();
  await page.keyboard.type("1:3");
  release();
  await expect(page.getByTestId("entry-confirm")).toBeVisible();
  await expect(cell(page, "Alpha", 1)).toBeFocused();
  await expect(cell(page, "Alpha", 1)).toHaveValue("1:3");
  expect(await stored(db, workspace)).toHaveLength(2);
});

test("the week picker moves between weeks and jumps to a date", async ({ page, db, workspace }) => {
  const a = await project(db, workspace, "Alpha");
  await seed(db, workspace, a, day(0), 9, 3600);
  await page.goto(week());
  await expect(page.getByTestId("timesheet-row")).toHaveCount(1);

  await page.getByRole("link", { name: "Previous week" }).click();
  await expect(page).toHaveURL(new RegExp(`week=${day(-7)}$`));
  await expect(page.getByTestId("timesheet-empty")).toBeVisible();
  await page.getByRole("link", { name: "Next week" }).click();
  await expect(cell(page, "Alpha", 0)).toHaveValue("1:00");

  await page.getByLabel("Go to the week of").fill(addDays(day(0), -12));
  await expect(page.getByTestId("timesheet-empty")).toBeVisible();
  // Still the same field, so a date typed digit by digit is not cut off.
  await expect(page.getByLabel("Go to the week of")).toBeFocused();
  await page.getByRole("link", { name: "This week" }).click();
  await expect(page).toHaveURL(/\/timesheet$/);
});
