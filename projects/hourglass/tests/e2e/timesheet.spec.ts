import { formatInTimeZone } from "date-fns-tz";
import type { Page } from "@playwright/test";
import type postgres from "postgres";
import { addDays, localDate, startOfLocalDay, startOfWeekDate } from "../../src/lib/time";
import { expect, test, type Workspace } from "./fixtures/account";
import { dateField, pickPreset, typeDates } from "./helpers";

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
  await expect(cell(page, "Website redesign", 0)).toHaveValue("2:00:00");
  await type(page, "Website redesign", 1, "1:30");
  await expect(total(page)).toHaveText("3:30:00");
  await expect(page.getByTestId("timesheet-row-total")).toHaveText("3:30:00");
  await expect(page.getByTestId("timesheet-day-total").nth(0)).toHaveText("2:00:00");

  await page.reload();
  await expect(cell(page, "Website redesign", 0)).toHaveValue("2:00:00");
  await expect(cell(page, "Website redesign", 1)).toHaveValue("1:30:00");
  await expect(total(page)).toHaveText("3:30:00");
  expect((await stored(db, workspace)).map((e) => [e.started_at.getTime(), e.duration_seconds])).toEqual([
    [startOfLocalDay(day(0), timeZone).getTime() + 9 * 3_600_000, 7200],
    [startOfLocalDay(day(1), timeZone).getTime() + 9 * 3_600_000, 5400],
  ]);

  await page.goto("/tracker");
  await expect(page.getByTestId("entry-row")).toHaveCount(2);

  await page.goto(`/reports/summary?from=${day(0)}&to=${day(6)}&group=project`);
  await expect(page.getByTestId("summary-total")).toContainText("3:30:00");
  await page.goto(`/reports/weekly?from=${day(0)}&to=${day(6)}`);
  await expect(page.getByTestId("weekly-total")).toHaveText("3:30:00");
});

test("the week start, date format, clock and duration format follow the user's preferences", async ({ page, db, workspace }) => {
  await db`update "user" set week_start = 'sunday', date_format = 'DD/MM/YYYY', time_format = '24h', duration_format = 'decimal' where id = ${workspace.userId}`;
  const a = await project(db, workspace, "Alpha");
  const b = await project(db, workspace, "Beta");
  const sunday = day(-1);
  await seed(db, workspace, a, sunday, 9, 4835);
  await seed(db, workspace, b, sunday, 14, 3600, "Client call");
  await page.goto(week());

  const short = (date: string) => formatInTimeZone(new Date(`${date}T12:00:00Z`), "UTC", "d MMM");
  const headings = Array.from({ length: 7 }, (_, i) => formatInTimeZone(new Date(`${addDays(sunday, i)}T12:00:00Z`), "UTC", "EEE, d MMM"));
  await expect(page.getByRole("columnheader")).toHaveText(["Project", ...headings, "Total"]);
  await expect(page.getByTestId("week-label")).toHaveText(`${short(sunday)} – ${short(addDays(sunday, 6))} ${addDays(sunday, 6).slice(0, 4)}`);
  const first = page.getByRole("textbox", { name: `Alpha, ${headings[0]}` });
  await expect(first).toHaveValue("1.34");
  await expect(page.getByTestId("timesheet-row-total")).toHaveText(["1.34", "1.00"]);
  await expect(page.getByTestId("timesheet-day-total").nth(0)).toHaveText("2.34");
  await expect(total(page)).toHaveText("2.34");

  // What the cell shows, typed back, is no change: the seconds stay.
  await first.fill("1.34");
  await first.press("Tab");
  await expect(first).toHaveValue("1.34");
  await expect(page.getByTestId("cell-saving")).toHaveCount(0);
  await expect(page.getByTestId("cell-saved")).toHaveCount(0);

  // Six hours from 09:00 runs into the 14:00 entry, and the question says when in the user's clock.
  await first.fill("6");
  await first.press("Tab");
  await expect(page.getByTestId("entry-confirm")).toContainText("14:00 – 15:00");
  expect((await stored(db, workspace)).map((e) => e.duration_seconds)).toEqual([4835, 3600]);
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
  await expect(cell(page, "Alpha", 1)).toHaveValue("0:45:00");
  await page.keyboard.press("ArrowUp");
  await expect(cell(page, "Alpha", 1)).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(cell(page, "Alpha", 0)).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(cell(page, "Alpha", 1)).toBeFocused();

  // Escape puts the saved value back and saves nothing.
  await page.keyboard.type("9");
  await page.keyboard.press("Escape");
  await expect(cell(page, "Alpha", 1)).toHaveValue("0:45:00");
  await expect(total(page)).toHaveText("2:45:00");
});

test("a cell with several entries takes a larger value as one more entry and refuses a smaller one", async ({ page, db, workspace }) => {
  const a = await project(db, workspace, "Alpha");
  await seed(db, workspace, a, day(0), 9, 3600);
  await seed(db, workspace, a, day(0), 13, 3600);
  await page.goto(week());

  await type(page, "Alpha", 0, "1");
  await expect(page.getByTestId("timesheet-cell-error")).toHaveText("This day has 2 entries, so edit them in the tracker.");
  await expect(cell(page, "Alpha", 0)).toHaveValue("2:00:00");
  expect(await stored(db, workspace)).toHaveLength(2);

  await type(page, "Alpha", 0, "3");
  await expect(cell(page, "Alpha", 0)).toHaveValue("3:00:00");
  await expect(total(page)).toHaveText("3:00:00");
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
  await expect(total(page)).toHaveText("0:00:00");
  await expect(page.getByTestId("timesheet-row")).toHaveCount(1);
  expect(await stored(db, workspace)).toHaveLength(0);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(cell(page, "Alpha", 0)).toHaveValue("1:00:00");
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
  await expect(cell(page, "Alpha", 0)).toHaveValue("1:00:00");
  expect((await stored(db, workspace)).map((e) => e.duration_seconds)).toEqual([3600, 3600]);

  await type(page, "Alpha", 0, "3");
  await question.getByRole("button", { name: "Save anyway" }).click();
  await expect(cell(page, "Alpha", 0)).toBeFocused();
  await expect(cell(page, "Alpha", 0)).toHaveValue("3:00:00");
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
  await expect(cell(page, "Alpha", 0)).toHaveValue("1:00:00");

  // A date typed in the picker goes to the week that holds it, and focus comes back to the field.
  await typeDates(page, { "Go to the week of": addDays(day(0), -12) });
  await expect(page).toHaveURL(new RegExp(`week=${day(-14)}$`));
  await expect(page.getByTestId("timesheet-empty")).toBeVisible();
  await expect(dateField(page)).toBeFocused();
  await pickPreset(page, "This week");
  await expect(page).toHaveURL(/\/timesheet$/);
});

test("a week two years back is one typed date away (B17)", async ({ page, db, workspace }) => {
  const a = await project(db, workspace, "Alpha");
  const old = addDays(monday(), -104 * 7);
  await seed(db, workspace, a, addDays(old, 2), 9, 3600);
  await page.goto(week());

  await typeDates(page, { "Go to the week of": addDays(old, 2) });

  await expect(page).toHaveURL(new RegExp(`week=${old}$`));
  await expect(page.getByRole("textbox", { name: `Alpha, ${heading(addDays(old, 2))}` })).toHaveValue("1:00:00");
});

/** Holds every save until `release` is called. */
async function holdSaves(page: Page): Promise<() => void> {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/timesheet?**", async (route) => {
    if (route.request().method() === "POST") await held;
    await route.continue();
  });
  return release;
}

/** Alpha and Beta with an hour each on Monday, so a longer Alpha entry overlaps Beta's. */
async function overlapping(db: postgres.Sql, workspace: Workspace) {
  await seed(db, workspace, await project(db, workspace, "Alpha"), day(0), 9, 3600);
  await seed(db, workspace, await project(db, workspace, "Beta"), day(0), 10, 3600);
}

test("a cell shows a spinner while it saves, then a check mark", async ({ page, db, workspace }) => {
  await seed(db, workspace, await project(db, workspace, "Alpha"), day(0), 9, 3600);
  await page.goto(week());
  const release = await holdSaves(page);
  await type(page, "Alpha", 0, "2");
  await expect(page.getByTestId("cell-saving")).toBeVisible();
  await expect(cell(page, "Alpha", 0)).toHaveAttribute("aria-busy", "true");
  release();
  await expect(page.getByTestId("cell-saved")).toBeVisible();
  await expect(page.getByTestId("cell-saving")).toHaveCount(0);
});

test("Escape while a cell is saving leaves the save alone, so Save anyway still writes", async ({ page, db, workspace }) => {
  await overlapping(db, workspace);
  await page.goto(week());
  const release = await holdSaves(page);
  await type(page, "Alpha", 0, "3");
  await cell(page, "Alpha", 0).click();
  await page.keyboard.press("Escape");
  release();
  await page.getByTestId("entry-confirm").getByRole("button", { name: "Save anyway" }).click();
  await expect.poll(async () => (await stored(db, workspace)).map((e) => e.duration_seconds)).toEqual([10800, 3600]);
});

test("a question closes when the cell's entries change under it", async ({ page, db, workspace }) => {
  await overlapping(db, workspace);
  await page.goto(week());
  let release!: () => void;
  const typed = new Promise<void>((resolve) => (release = resolve));
  let posts = 0;
  // The first save gets its question; the entry then changes elsewhere, and the next save brings the new week.
  await page.route("**/timesheet?**", async (route) => {
    if (route.request().method() !== "POST" || posts++ > 0) return route.continue();
    await typed;
    const response = await route.fetch();
    await db`update time_entries set duration_seconds = 1800, ended_at = started_at + interval '30 minutes' where workspace_id = ${workspace.id} and started_at = ${new Date(startOfLocalDay(day(0), timeZone).getTime() + 9 * 3_600_000)}`;
    await route.fulfill({ response });
  });
  await type(page, "Alpha", 0, "3");
  await type(page, "Alpha", 1, "1");
  release();
  await expect(cell(page, "Alpha", 0)).toHaveValue("0:30:00");
  await expect(page.getByTestId("entry-confirm")).toHaveCount(0);
});

test("a value that didn't save stays marked after its message is closed, offline too", async ({ page, db, workspace }) => {
  await seed(db, workspace, await project(db, workspace, "Alpha"), day(0), 9, 3600);
  await page.goto(week());
  const message = page.getByTestId("timesheet-cell-error");
  const elsewhere = page.getByRole("heading", { level: 1 });

  await type(page, "Alpha", 1, "soon");
  await expect(message).toBeVisible();
  await elsewhere.click();
  await expect(message).toHaveCount(0);
  await expect(cell(page, "Alpha", 1)).toHaveValue("soon");
  await expect(cell(page, "Alpha", 1)).toHaveAttribute("aria-invalid", "true");
  await expect(cell(page, "Alpha", 1)).toHaveAccessibleDescription("Use a format like 1:30, 1h 30m, 90m or 1.5.");
  await cell(page, "Alpha", 1).click();
  await expect(message).toBeVisible();
  await cell(page, "Alpha", 1).press("Escape");
  await expect(cell(page, "Alpha", 1)).not.toHaveAttribute("aria-invalid", "true");

  await page.route("**/timesheet?**", (route) => (route.request().method() === "POST" ? route.abort("internetdisconnected") : route.continue()));
  await type(page, "Alpha", 2, "2");
  await expect(message).toBeVisible();
  await elsewhere.click();
  await expect(message).toHaveCount(0);
  await expect(cell(page, "Alpha", 2)).toHaveValue("2");
  await expect(cell(page, "Alpha", 2)).toHaveAttribute("aria-invalid", "true");
});

test("Enter and the arrows stay on a value that can't be saved, and the message opens above it", async ({ page, db, workspace }) => {
  await overlapping(db, workspace);
  await page.goto(week());
  for (const key of ["Enter", "ArrowDown", "ArrowRight"]) {
    await cell(page, "Alpha", 1).fill("soon");
    await cell(page, "Alpha", 1).press(key);
    await expect(page.getByTestId("timesheet-cell-error")).toBeVisible();
    await expect(cell(page, "Alpha", 1)).toBeFocused();
    await cell(page, "Alpha", 1).press("Escape");
  }
  await cell(page, "Alpha", 1).fill("soon");
  await cell(page, "Alpha", 1).press("Enter");
  await page.getByRole("heading", { level: 1 }).click();
  await expect(page.getByTestId("timesheet-cell-error")).toHaveCount(0);
  await cell(page, "Alpha", 1).press("Enter");
  await cell(page, "Alpha", 1).press("Escape");
  await cell(page, "Alpha", 1).fill("soon");
  await cell(page, "Alpha", 1).press("Enter");
  const at = (await cell(page, "Alpha", 1).boundingBox())!;
  await expect
    .poll(async () => {
      const popup = (await page.locator("[data-slot=popover-content]").boundingBox())!;
      return popup.y + popup.height <= at.y;
    })
    .toBe(true);
});

test("an empty week offers Add row, and adding a row moves to its first day", async ({ page, db, workspace }) => {
  await project(db, workspace, "Alpha");
  await page.goto(week());
  const empty = page.getByTestId("timesheet-empty");
  await expect(empty).toContainText("No time this week");
  await expect(page.getByRole("table")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add row" })).toHaveCount(1);
  const pick = async () => {
    await page.getByRole("button", { name: "Add row" }).click();
    await page.getByRole("option", { name: "Alpha" }).click();
  };
  await pick();
  await expect(cell(page, "Alpha", 0)).toBeFocused();
  // 32px control and 6px above and below, plus the 1px rule.
  expect((await page.getByTestId("timesheet-row").boundingBox())!.height).toBeLessThanOrEqual(45);
  // Already listed: the row is the same one, and the focus goes back to it.
  await pick();
  await expect(cell(page, "Alpha", 0)).toBeFocused();
  await expect(page.getByTestId("timesheet-row")).toHaveCount(1);
});

// A phone, a tablet and a laptop: at each the days scroll under the sticky name column.
for (const width of [375, 768, 1280]) {
  test(`at ${width}px the project name stays in view and no focused day hides behind it`, async ({ page, db, workspace }) => {
    await page.setViewportSize({ width, height: 740 });
    await seed(db, workspace, await project(db, workspace, "Website redesign and launch"), day(0), 9, 3600);
    await page.goto(week());
    const name = page.getByRole("rowheader", { name: "Website redesign and launch" });
    const row = "Website redesign and launch";
    // Right edge of the name column and left edge of the focused day, as drawn.
    const gap = async (offset: number) => {
      const [n, c] = [(await name.boundingBox())!, (await cell(page, row, offset).boundingBox())!];
      return { nameAt: n.x >= 0 && n.x < width, clear: c.x >= n.x + n.width && c.x + c.width <= width };
    };
    await expect(name).toBeVisible(); // a table React has not revealed yet measures 0
    // Only worth something while the days don't all fit.
    expect(await page.locator("[data-slot=table-container]").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeGreaterThan(0);
    await cell(page, row, 0).click();
    for (let offset = 1; offset < 7; offset++) {
      await page.keyboard.press("Tab");
      await expect.poll(() => gap(offset)).toEqual({ nameAt: true, clear: true });
    }
    for (let offset = 5; offset >= 0; offset--) {
      await page.keyboard.press("Shift+Tab");
      await expect.poll(() => gap(offset)).toEqual({ nameAt: true, clear: true });
    }
    // The longest usual value, h:mm:ss with two hour digits, shows whole even in the narrowest cell.
    await cell(page, row, 0).fill("10:30:00");
    expect(await cell(page, row, 0).evaluate((i) => i.scrollWidth - i.clientWidth)).toBeLessThanOrEqual(0);
    await cell(page, row, 0).press("Escape");
    // A decimal keypad has no ":", "h" or "m".
    await expect(cell(page, row, 0)).not.toHaveAttribute("inputmode", "decimal");
  });
}
