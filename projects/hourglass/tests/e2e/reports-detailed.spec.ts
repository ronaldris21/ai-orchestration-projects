// CLK-21: the detailed report in the browser. Entries sit in last week at fixed UTC hours, so nothing here depends on the
// time of day the run happens.
import type { Page } from "@playwright/test";
import type postgres from "postgres";
import { addDays, localDate, startOfWeekDate } from "../../src/lib/time";
import { expect, test, type Workspace } from "./fixtures/account";
import { dateField, pickPreset, shownBox } from "./helpers";

test.use({ timezoneId: "UTC" });

const monday = () => addDays(startOfWeekDate(localDate(new Date(), "UTC"), 1), -7);
const lastWeek = () => `from=${monday()}&to=${addDays(monday(), 6)}`;

/** The row's day as the report writes it: "Thu, Mar 12", with the year when it isn't this one. */
function dayText(date: string): string {
  const year = date.slice(0, 4) === localDate(new Date(), "UTC").slice(0, 4) ? undefined : "numeric";
  return new Intl.DateTimeFormat("en-US", { weekday: "short", month: "short", day: "numeric", year, timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
}

type Seed = { userId?: string; day?: number; hour?: number; minutes?: number; description: string; billable?: boolean };

async function seed(db: postgres.Sql, workspace: Workspace, entries: Seed[]) {
  const rows = entries.map(({ userId = workspace.userId, day = 1, hour = 9, minutes = 60, description, billable = false }) => {
    const start = new Date(Date.parse(`${addDays(monday(), day)}T00:00:00Z`) + hour * 3_600_000);
    return {
      workspace_id: workspace.id,
      user_id: userId,
      description,
      billable,
      started_at: start,
      ended_at: new Date(start.getTime() + minutes * 60_000),
      duration_seconds: minutes * 60,
    };
  });
  await db`insert into time_entries ${db(rows)}`;
}

const rows = (page: Page) => page.getByTestId("detailed-row");
const row = (page: Page, description: string) => rows(page).filter({ hasText: description });
const total = (page: Page) => page.getByTestId("summary-total");

async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState("networkidle"); // the controls only work once the page has hydrated
}

async function editDuration(page: Page, description: string, text: string) {
  await row(page, description).getByRole("button", { name: /^\d+:\d{2}:\d{2}$/ }).click();
  await page.getByRole("textbox", { name: "Edit duration" }).fill(text);
  await page.getByRole("textbox", { name: "Edit duration" }).press("Enter");
}

test("detailed: an admin changes a member's duration for last week, and the summary total moves by the same amount", async ({ page, db, workspace, addMember }) => {
  await db`update workspace_members set role = 'admin' where workspace_id = ${workspace.id} and user_id = ${workspace.userId}`;
  const ada = await addMember("Ada Member");
  await seed(db, workspace, [
    { description: "Own planning", minutes: 30 },
    { userId: ada.userId, day: 2, description: "Ada's build", billable: true },
  ]);

  await open(page, `/reports/summary?${lastWeek()}`);
  await expect(total(page)).toHaveText("1:30:00");
  await page.getByRole("link", { name: "Detailed" }).click();
  await expect(page).toHaveURL(new RegExp(`/reports/detailed\\?${lastWeek()}`));
  await expect(dateField(page)).toHaveAttribute("data-preset", "lastWeek");
  await expect(page).toHaveTitle("Detailed report · Hourglass");
  await expect(rows(page)).toHaveCount(2);
  await expect(rows(page).first()).toContainText("Ada's build");
  await expect(row(page, "Ada's build").getByTestId("detailed-user")).toHaveText("Ada Member");
  await expect(row(page, "Ada's build").getByTestId("detailed-date")).toHaveText(dayText(addDays(monday(), 2)));
  await expect(page.getByTestId("detailed-range")).toHaveText("Showing 1–2 of 2");

  await page.waitForLoadState("networkidle");
  await editDuration(page, "Ada's build", "2:15");
  await expect(total(page)).toHaveText("2:45:00");
  await expect(page.getByTestId("summary-billable")).toHaveText("2:15:00");

  await page.getByRole("link", { name: "Summary" }).click();
  await expect(page).toHaveURL(/\/reports\/summary\?/);
  await expect(total(page)).toHaveText("2:45:00");
  const [saved] = await db<{ user_id: string }[]>`select user_id from time_entries where workspace_id = ${workspace.id} and description = ${"Ada's build"}`;
  expect(saved!.user_id).toBe(ada.userId);
});

test("detailed: description, project, tags, billable and times are edited in place and saved", async ({ page, db, workspace }) => {
  await db`insert into projects (workspace_id, name, color, billable_by_default) values (${workspace.id}, 'Website redesign', '#2563eb', false)`;
  await db`insert into tags (workspace_id, name) values (${workspace.id}, 'design')`;
  await seed(db, workspace, [{ description: "Draft" }]);
  await open(page, `/reports/detailed?${lastWeek()}`);
  const entry = rows(page).first();

  await entry.getByRole("button", { name: "Draft" }).click();
  await page.getByRole("textbox", { name: "Edit description" }).fill("Final copy");
  await page.getByRole("textbox", { name: "Edit description" }).press("Enter");
  await entry.getByTestId("project-picker").click();
  await page.getByRole("option", { name: "Website redesign" }).click();
  await entry.getByTestId("tag-picker").click();
  await page.getByRole("option", { name: "design", exact: true }).click();
  await page.keyboard.press("Escape");
  await entry.getByRole("button", { name: "Billable" }).click();
  await expect(page.getByTestId("summary-billable")).toHaveText("1:00:00");
  await entry.getByTitle("Edit start, end and date").click();
  const editor = page.getByLabel("Edit time");
  await editor.getByLabel("End time").fill("11:30");
  await editor.getByLabel("End time").press("Enter");
  await expect(total(page)).toHaveText("2:30:00");
  await expect(page.getByTestId("summary-billable")).toHaveText("2:30:00");

  await page.reload();
  await expect(entry).toContainText("Final copy");
  await expect(entry.getByTestId("project-name")).toHaveText("Website redesign");
  await expect(entry).toContainText("design");
  await expect(entry.getByRole("button", { name: "Billable" })).toHaveAttribute("aria-pressed", "true");
  await expect(entry).toContainText("9:00 AM – 11:30 AM");
});

test("detailed: an edit that overlaps asks in the row before it saves", async ({ page, db, workspace }) => {
  await seed(db, workspace, [
    { description: "First", hour: 9 },
    { description: "Second", hour: 10 },
  ]);
  await open(page, `/reports/detailed?${lastWeek()}`);
  await editDuration(page, "First", "1:30");
  await expect(page.getByTestId("entry-confirm")).toContainText("Overlaps");
  await expect(total(page)).toHaveText("2:00:00");
  // The question spans the table's own columns: one cell, as wide as the header row.
  const columns = await page.getByRole("columnheader").count();
  await expect(page.locator("td[colspan]")).toHaveAttribute("colspan", String(columns));
  await page.getByRole("button", { name: "Save anyway" }).click();
  await expect(total(page)).toHaveText("2:30:00");
});

test("detailed: at 375 the overlap question and both its answers are on screen together", async ({ page, db, workspace }) => {
  await seed(db, workspace, [
    { description: "First", hour: 9 },
    { description: "Second", hour: 10 },
  ]);
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page, `/reports/detailed?${lastWeek()}`);
  await editDuration(page, "First", "1:30");
  const question = page.getByTestId("entry-confirm");
  await question.scrollIntoViewIfNeeded();
  // Wherever the table is scrolled sideways, the question stays put.
  for (const left of [0, 10_000]) {
    await page.getByTestId("detailed-table").locator('[data-slot="table-container"]').evaluate((el, x) => el.scrollTo({ left: x }), left);
    await expect(question.getByRole("alert")).toBeInViewport({ ratio: 1 });
    await expect(question.getByRole("button", { name: "Cancel" })).toBeInViewport({ ratio: 1 });
    await expect(question.getByRole("button", { name: "Save anyway" })).toBeInViewport({ ratio: 1 });
  }
});

test("detailed: at 375 Tab goes through a row as it reads, and the tags cover nobody's name", async ({ page, db, workspace, addMember }) => {
  await db`update workspace_members set role = 'admin' where workspace_id = ${workspace.id} and user_id = ${workspace.userId}`;
  const name = "Mireille Dubois-Laurent de la Fontaine";
  const member = await addMember(name);
  await db`insert into projects (workspace_id, name, color) values (${workspace.id}, 'Website redesign', '#2563eb')`;
  await seed(db, workspace, [{ userId: member.userId, description: "Draft" }]);
  const [tag] = await db<{ id: string }[]>`insert into tags (workspace_id, name) values (${workspace.id}, 'design') returning id`;
  await db`insert into time_entry_tags (time_entry_id, tag_id, workspace_id) select id, ${tag!.id}, ${workspace.id} from time_entries where workspace_id = ${workspace.id}`;
  await db`update time_entries set project_id = (select id from projects where workspace_id = ${workspace.id}) where workspace_id = ${workspace.id}`;
  await page.setViewportSize({ width: 375, height: 812 });
  await open(page, `/reports/detailed?${lastWeek()}`);
  const entry = rows(page).first();

  const controls = await entry.locator("button:visible").count();
  const seen: { x: number; y: number }[] = [];
  await entry.locator("button:visible").first().focus();
  for (let i = 0; i < controls; i++) {
    seen.push(
      await page.evaluate(() => {
        const box = document.activeElement!.getBoundingClientRect();
        return { x: box.x, y: box.y + box.height / 2 };
      }),
    );
    await page.keyboard.press("Tab");
  }
  // Each stop is further along its line, or on a line below: lines are over 16px apart, controls of one line are not.
  for (const [i, next] of seen.slice(1).entries()) {
    const at = seen[i]!;
    const sameLine = Math.abs(next.y - at.y) < 16;
    expect(sameLine ? next.x > at.x : next.y > at.y, `stop ${i + 1} after stop ${i}: ${JSON.stringify([at, next])}`).toBe(true);
  }

  const [who, tags] = await Promise.all([entry.locator('[data-testid="detailed-date"] + span'), entry.getByTestId("tag-picker")].map(shownBox));
  const apart = who!.x + who!.width <= tags!.x || tags!.x + tags!.width <= who!.x || who!.y + who!.height <= tags!.y || tags!.y + tags!.height <= who!.y;
  expect(apart, JSON.stringify({ who, tags })).toBe(true);
  expect(who!.x + who!.width).toBeLessThanOrEqual(375);
  const [date, duration] = await Promise.all([entry.getByTestId("detailed-date"), entry.getByTestId("entry-duration")].map(shownBox));
  expect(date!.x + date!.width, "the duration is printed over the time").toBeLessThanOrEqual(duration!.x);
});

test("detailed: a delete takes the row and its time away, and Undo brings both back", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Only one" }]);
  await open(page, `/reports/detailed?${lastWeek()}`);
  await row(page, "Only one").getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Duplicate" })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(page.getByTestId("detailed-empty")).toBeVisible();
  await expect(total(page)).toHaveText("0:00:00");
  await page.getByTestId("entry-toast").getByRole("button", { name: "Undo" }).click();
  await expect(row(page, "Only one")).toBeVisible();
  await expect(total(page)).toHaveText("1:00:00");
});

test("detailed: 50 rows a page, with totals for the whole set and filters that start again at page 1", async ({ page, db, workspace }) => {
  await seed(
    db,
    workspace,
    Array.from({ length: 60 }, (_, i) => ({ description: `Task ${String(i).padStart(2, "0")}`, day: Math.floor(i / 12), hour: i % 12, minutes: 1, billable: i < 55 })),
  );
  await open(page, `/reports/detailed?${lastWeek()}`);
  await expect(rows(page)).toHaveCount(50);
  await expect(rows(page).first()).toContainText("Task 59");
  await expect(page.getByTestId("detailed-range")).toHaveText("Showing 1–50 of 60");
  await expect(total(page)).toHaveText("1:00:00");

  // Paging shows the same pending state as a filter change: hold the next page's payload back and look.
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => url.pathname === "/reports/detailed" && url.searchParams.get("page") === "2",
    async (route) => {
      if (!route.request().headers()["next-router-prefetch"]) await gate;
      await route.continue();
    },
  );
  await expect(page.getByRole("link", { name: "Next" })).toHaveAttribute("href", /page=2$/);
  await page.getByRole("link", { name: "Next" }).click();
  await expect(page.getByTestId("summary-results")).toHaveAttribute("aria-busy", "true");
  await expect(page.getByText("Updating…")).toBeVisible();
  release();
  await expect(page.getByTestId("detailed-range")).toHaveText("Showing 51–60 of 60");
  await expect(page.getByTestId("summary-results")).not.toHaveAttribute("aria-busy", /.*/);
  await expect(rows(page)).toHaveCount(10);
  await expect(rows(page).last()).toContainText("Task 00");
  await expect(total(page)).toHaveText("1:00:00");

  await page.getByTestId("report-filters").getByLabel("Billable").selectOption("yes");
  await expect(page.getByTestId("detailed-range")).toHaveText("Showing 1–50 of 55");
  await expect(page).not.toHaveURL(/page=/);
  await page.getByRole("link", { name: "Summary" }).click();
  await expect(page).toHaveURL(/\/reports\/summary\?.*billable=yes/);
  await expect(total(page)).toHaveText("0:55:00");
});

test("detailed: a member sees only their own entries and no User column, even with a hand-edited URL", async ({ page, db, workspace, addMember }) => {
  const ada = await addMember("Ada Admin", "admin");
  await db`update workspace_members set role = 'member' where workspace_id = ${workspace.id} and user_id = ${workspace.userId}`;
  await seed(db, workspace, [{ description: "Mine" }, { userId: ada.userId, hour: 11, description: "Not mine" }]);
  await open(page, `/reports/detailed?${lastWeek()}&team=${ada.userId}&page=7`);
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page).first()).toContainText("Mine");
  await expect(page.getByRole("columnheader", { name: "User" })).toHaveCount(0);
  await expect(page.getByTestId("filter-team")).toHaveCount(0);
  await expect(total(page)).toHaveText("1:00:00");
});

test("detailed: the range and filters stay when switching between any two report tabs", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Deploy", billable: true }]);
  // Longer than a week, so the weekly report (which shows the week of `from`) must not narrow what the others get back.
  const range = `from=${monday()}&to=${addDays(monday(), 11)}`;
  await open(page, `/reports/summary?${range}&group=project&billable=yes&description=Deploy`);
  const tabs = page.getByRole("navigation", { name: "Report type" });
  const filters = page.getByTestId("report-filters");
  // Every ordered pair of the three reports, as one walk.
  for (const tab of ["Detailed", "Weekly", "Summary", "Weekly", "Detailed", "Summary"]) {
    await tabs.getByRole("link", { name: tab }).click();
    await expect(tabs.getByRole("link", { name: tab })).toHaveAttribute("aria-current", "page");
    await expect(page).toHaveURL(new RegExp(`/reports/${tab.toLowerCase()}\\?${range}&group=project&billable=yes&description=Deploy$`));
    await expect(filters.getByLabel("Billable")).toHaveValue("yes");
    await expect(filters.getByLabel("Description contains")).toHaveValue("Deploy");
    if (tab === "Weekly") await expect(page.getByTestId("week-label")).toBeVisible();
    else await expect(dateField(page)).toHaveAttribute("data-to", addDays(monday(), 11));
  }
});

test("detailed: times, dates and durations are written the way the user chose", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Deploy", hour: 13 }]);
  await db`update "user" set time_format = '12h', date_format = 'DD/MM/YYYY', duration_format = 'decimal' where id = ${workspace.userId}`;
  await open(page, `/reports/detailed?${lastWeek()}`);
  const entry = row(page, "Deploy");
  const date = addDays(monday(), 1);
  const dayMonth = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
  await expect(entry).toContainText("1:00 PM – 2:00 PM");
  await expect(entry.getByTestId("detailed-date")).toContainText(dayMonth);
  await expect(entry.getByTestId("entry-duration")).toHaveText("1.00");
  await expect(total(page)).toHaveText("1.00");

  await db`update "user" set time_format = '24h' where id = ${workspace.userId}`;
  await page.reload();
  await expect(entry).toContainText("13:00 – 14:00");
});

test("detailed: a week that starts on Sunday runs Sunday to Saturday", async ({ page, db, workspace }) => {
  // `day` counts from last week's Monday: -1 is the Sunday before it, 6 the Sunday after.
  await seed(db, workspace, [
    { description: "Opening Sunday", day: -1 },
    { description: "Next Sunday", day: 6 },
  ]);
  await db`update "user" set week_start = 'sunday' where id = ${workspace.userId}`;
  const sunday = addDays(startOfWeekDate(localDate(new Date(), "UTC"), 0), -7);
  await open(page, "/reports/detailed");
  await pickPreset(page, "Last week");
  await expect(page).toHaveURL(new RegExp(`from=${sunday}&to=${addDays(sunday, 6)}`));
  // On a Sunday, the Sunday-first week is one week past the Monday-first one the seed counts from.
  const onSunday = new Date().getUTCDay() === 0;
  await expect(rows(page)).toHaveCount(1);
  await expect(rows(page)).toContainText(onSunday ? "Next Sunday" : "Opening Sunday");
});
