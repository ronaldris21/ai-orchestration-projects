// CLK-16: the per-day bars, the donut and group by tag on the Summary report.
import type postgres from "postgres";
import { addDays, localDate, startOfLocalDay, startOfWeekDate } from "../../src/lib/time";
import { expect, test, type Workspace } from "./fixtures/account";
import { shownBox } from "./helpers";

const timeZone = "UTC";
test.use({ timezoneId: timeZone });

/** Last week, so every day of the seeded week is in the past whenever the test runs. */
const monday = addDays(startOfWeekDate(localDate(new Date(), timeZone), 1), -7);
const WEEK = `/reports/summary?from=${monday}&to=${addDays(monday, 6)}`;

async function seedWeek(db: postgres.Sql, workspace: Workspace) {
  const [project] = await db<{ id: string }[]>`insert into projects (workspace_id, name, color) values (${workspace.id}, 'Website redesign', '#2563eb') returning id`;
  const tags = await db<{ id: string }[]>`insert into tags (workspace_id, name) values (${workspace.id}, 'design'), (${workspace.id}, 'meeting') returning id`;
  const entry = (day: number, seconds: number, projectId: string | null, billable: boolean) => {
    const started = new Date(startOfLocalDay(addDays(monday, day), timeZone).getTime() + 9 * 3_600_000);
    return {
      workspace_id: workspace.id,
      user_id: workspace.userId,
      project_id: projectId,
      billable,
      started_at: started,
      ended_at: new Date(started.getTime() + seconds * 1000),
      duration_seconds: seconds,
    };
  };
  const [first] = await db<{ id: string }[]>`insert into time_entries ${db([entry(0, 5400, project!.id, true)])} returning id`;
  await db`insert into time_entries ${db([entry(0, 1800, project!.id, false), entry(2, 3600, null, false)])}`;
  await db`insert into time_entry_tags ${db(tags.map((t) => ({ time_entry_id: first!.id, tag_id: t.id, workspace_id: workspace.id })))}`;
}

test("reports: a seeded week shows 7 bars, and hovering or focusing one shows its exact duration", async ({ page, db, workspace }) => {
  await seedWeek(db, workspace);
  await page.goto(WEEK);
  await page.waitForLoadState("networkidle");
  const bars = page.getByTestId("chart-bar");
  await expect(bars).toHaveCount(7);
  await expect(page.getByTestId("chart-tooltip")).toHaveCount(0);

  await bars.nth(0).hover();
  const tooltip = page.getByRole("tooltip");
  await expect(tooltip).toContainText("Total 2:00:00");
  await expect(tooltip).toContainText("Billable 1:30:00");
  await expect(tooltip).toContainText("Non-billable 0:30:00");

  await bars.nth(0).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect(bars.nth(2)).toBeFocused();
  await expect(tooltip).toContainText("Total 1:00:00");
});

test("reports: the donut's legend and tooltip show each project's duration and share", async ({ page, db, workspace }) => {
  await seedWeek(db, workspace);
  await page.goto(WEEK);
  await page.waitForLoadState("networkidle");
  const legend = page.getByTestId("donut-legend-row");
  await expect(legend).toHaveCount(2);
  await expect(legend.nth(0)).toContainText("Website redesign");
  await expect(legend.nth(0)).toContainText("2:00:00");
  await expect(legend.nth(0)).toContainText("66.7%");
  await legend.nth(1).hover();
  const tooltip = page.getByTestId("donut-tooltip");
  await expect(tooltip).toContainText("(No project)");
  await expect(tooltip).toContainText("1:00:00");
  await expect(tooltip).toContainText("33.3%");
  await expect(page.getByTestId("donut-slice")).toHaveCount(2);
});

test("reports: group by tag counts an entry in each tag, shows (No tag), keeps the real total and says why", async ({ page, db, workspace }) => {
  await seedWeek(db, workspace);
  await page.goto(WEEK);
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("summary-tag-note")).toHaveCount(0);
  await page.getByLabel("Group by").selectOption("tag");
  await expect(page).toHaveURL(/group=tag/);

  const rows = page.getByTestId("summary-group-row");
  await expect(rows).toHaveCount(3);
  await expect(rows.filter({ hasText: "(No tag)" }).getByTestId("summary-duration")).toHaveText("1:30:00");
  await expect(rows.filter({ hasText: "design" }).getByTestId("summary-duration")).toHaveText("1:30:00");
  await expect(rows.filter({ hasText: "meeting" }).getByTestId("summary-duration")).toHaveText("1:30:00");
  await expect(page.getByTestId("summary-total-row-duration")).toHaveText("3:00:00");
  await expect(page.getByTestId("summary-total")).toHaveText("3:00:00");
  await expect(page.getByTestId("summary-tag-note")).toContainText("counts in each tag's row");
  const caption = page.getByTestId("summary-donut").getByText("Tags overlap. Slices compare tags; % is of total time.");
  await expect(caption).toBeVisible();

  await page.getByLabel("Group by").selectOption("project");
  await page.getByLabel("Then by").selectOption("tag");
  await expect(page).toHaveURL(/sub=tag/);
  await expect(page.getByTestId("summary-tag-note")).toBeVisible();
  await expect(caption).toHaveCount(0);
});

/** Ten tags on the same hour: the ring folds two of them, which add up to more than the whole report. */
async function seedTenTags(db: postgres.Sql, workspace: Workspace) {
  await seedWeek(db, workspace);
  const [entry] = await db<{ id: string }[]>`select id from time_entries where workspace_id = ${workspace.id} and project_id is null`;
  const tags = await db<{ id: string }[]>`insert into tags ${db(Array.from({ length: 10 }, (_, i) => ({ workspace_id: workspace.id, name: `area ${i}` })))} returning id`;
  await db`insert into time_entry_tags ${db(tags.map((t) => ({ time_entry_id: entry!.id, tag_id: t.id, workspace_id: workspace.id })))}`;
}

test('reports: "Other" for tags shows no duration or share, which would pass the report\'s total', async ({ page, db, workspace }) => {
  await seedTenTags(db, workspace);
  await page.goto(`${WEEK}&group=tag`);
  await page.waitForLoadState("networkidle");
  const other = page.getByTestId("donut-legend-row").filter({ hasText: "Other (" });
  await expect(other).toHaveText(/^9Other \(\d+ tags\)$/);
  await other.hover();
  await expect(page.getByTestId("donut-tooltip")).toHaveText(/^Other \(\d+ tags\)$/);
  await expect(page.getByTestId("donut-slice")).toHaveCount(9);
});

test("reports: every slice carries its legend number, a thin one outside the ring", async ({ page, db, workspace }) => {
  await seedWeek(db, workspace);
  const [small] = await db<{ id: string }[]>`insert into projects (workspace_id, name, color) values (${workspace.id}, 'Admin', '#2563eb') returning id`;
  const started = new Date(startOfLocalDay(addDays(monday, 4), timeZone).getTime() + 9 * 3_600_000);
  await db`insert into time_entries (workspace_id, user_id, project_id, started_at, ended_at, duration_seconds)
    values (${workspace.id}, ${workspace.userId}, ${small!.id}, ${started}, ${new Date(started.getTime() + 60_000)}, 60)`;
  await page.goto(WEEK);
  const numbers = page.getByTestId("donut-number");
  await expect(numbers).toHaveText(["1", "2", "3"]);
  const outside = page.locator('[data-testid="donut-number"][data-label="outside"]');
  await expect(outside).toHaveCount(1);
  const [number, card] = await Promise.all([outside.locator("text"), page.getByTestId("summary-donut")].map(shownBox));
  expect(number!.x).toBeGreaterThanOrEqual(card!.x);
  expect(number!.x + number!.width).toBeLessThanOrEqual(card!.x + card!.width);
  expect(number!.y).toBeGreaterThanOrEqual(card!.y);
});

test("reports: a range over 31 days shows weekly bars", async ({ page, db, workspace }) => {
  await seedWeek(db, workspace);
  await page.goto(`/reports/summary?from=${addDays(monday, -35)}&to=${addDays(monday, 6)}`);
  await expect(page.getByRole("heading", { name: "Time per week" })).toBeVisible();
  await expect(page.getByTestId("chart-bar")).toHaveCount(6);
});

test("reports: at 375 the charts fit the screen", async ({ page, db, workspace }) => {
  await seedWeek(db, workspace);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/reports/summary?from=${addDays(monday, -24)}&to=${addDays(monday, 6)}`);
  await expect(page.getByTestId("chart-bar")).toHaveCount(31);
  for (const id of ["summary-chart", "summary-donut"]) {
    await expect(page.getByTestId(id)).toBeVisible(); // the streamed page is hidden until React swaps it in
    const card = (await page.getByTestId(id).boundingBox())!;
    expect(card.x).toBeGreaterThanOrEqual(0);
    expect(card.x + card.width).toBeLessThanOrEqual(375);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});

test.describe("at 375, by touch", () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  test("reports: a month chart is read by touch, the reading stays, and Next moves a month", async ({ page, db, workspace }) => {
    // An hour in June of the year the report shows: without time in the range there is no chart.
    const hour = { started_at: new Date("2025-06-02T09:00:00Z"), ended_at: new Date("2025-06-02T10:00:00Z"), duration_seconds: 3600 };
    await db`insert into time_entries ${db([{ workspace_id: workspace.id, user_id: workspace.userId, billable: false, ...hour }])}`;
    await page.goto("/reports/summary?from=2025-01-01&to=2025-12-31");
    await page.waitForLoadState("networkidle");
    const bars = page.getByTestId("chart-bar");
    await expect(bars).toHaveCount(12);
    const june = await shownBox(bars.nth(5));
    expect(june.width).toBeLessThan(44); // narrower than a comfortable touch target
    await page.touchscreen.tap(june.x + june.width / 2, june.y + june.height / 2);
    const reading = page.getByTestId("chart-tooltip");
    await expect(reading).toContainText("June 2025");
    // The reading sits at the top of the plot: the bars it reads must stay in sight under it.
    const [plot, box] = await Promise.all([page.getByRole("group", { name: "Time per month" }), reading].map(shownBox));
    expect(box!.y + box!.height - plot!.y, `the reading covers most of the ${plot!.height}px plot`).toBeLessThan(plot!.height / 2);
    await page.getByRole("button", { name: "Next", exact: true }).tap();
    await expect(reading).toContainText("July 2025");
    await page.getByRole("button", { name: "Previous", exact: true }).tap();
    await expect(reading).toContainText("June 2025");
    await page.getByRole("heading", { name: "Reports" }).tap({ force: true });
    await expect(reading).toHaveCount(0);
  });
});
