// CLK-406: "My week", the caller's own hours per day and top projects, one week at a time.
import type { Locator, Page } from "@playwright/test";
import type postgres from "postgres";
import { createFormatter } from "../../src/lib/format/formatter";
import { DEFAULT_PREFERENCES } from "../../src/lib/format/preferences";
import { addDays, localDate, startOfLocalDay, startOfWeekDate } from "../../src/lib/time";
import { expect, test, type Workspace } from "./fixtures/account";
import { dateField, shownBox } from "./helpers";

const timeZone = "UTC";
test.use({ timezoneId: timeZone });

/** A fixed past week (Monday 2026-03-09), so nothing seeded on it depends on when the test runs. */
const MONDAY = "2026-03-09";
const WEEK = `/dashboard?week=${MONDAY}`;

type Entry = { userId: string; date: string; hour: number; seconds: number | null; projectId?: string; billable?: boolean };

async function seed(db: postgres.Sql, workspaceId: string, entries: Entry[]) {
  await db`insert into time_entries ${db(
    entries.map((e) => {
      const started = new Date(startOfLocalDay(e.date, timeZone).getTime() + e.hour * 3_600_000);
      return {
        workspace_id: workspaceId,
        user_id: e.userId,
        project_id: e.projectId ?? null,
        billable: e.billable ?? false,
        started_at: started,
        ended_at: e.seconds === null ? null : new Date(started.getTime() + e.seconds * 1000),
        duration_seconds: e.seconds,
      };
    }),
  )}`;
}

async function addProjects(db: postgres.Sql, workspaceId: string, names: string[], client = "Acme Co") {
  const [owner] = await db<{ id: string }[]>`insert into clients (workspace_id, name) values (${workspaceId}, ${client}) returning id`;
  const ids: string[] = [];
  for (const name of names) {
    const [row] = await db<{ id: string }[]>`insert into projects (workspace_id, client_id, name, color) values (${workspaceId}, ${owner!.id}, ${name}, '#2563eb') returning id`;
    ids.push(row!.id);
  }
  return ids;
}

/** Six projects and time without one for the owner, and a teammate's hours that must not show. */
async function seedWeek(db: postgres.Sql, workspace: Workspace, teammate: string) {
  const [web, brand, report, admin, ops, small] = await addProjects(db, workspace.id, ["Website redesign", "Brand guidelines", "Quarterly report", "Internal admin", "Operations", "Small jobs"]);
  const mine = workspace.userId;
  await seed(db, workspace.id, [
    { userId: mine, date: MONDAY, hour: 8, seconds: 5400, projectId: web, billable: true },
    { userId: mine, date: MONDAY, hour: 13, seconds: 3000, projectId: brand },
    { userId: mine, date: "2026-03-10", hour: 23, seconds: 7200, projectId: report, billable: true }, // ends on Wednesday
    { userId: mine, date: "2026-03-11", hour: 10, seconds: 2400 },
    { userId: mine, date: "2026-03-12", hour: 9, seconds: 1800, projectId: admin },
    { userId: mine, date: "2026-03-12", hour: 11, seconds: 1200, projectId: ops },
    { userId: mine, date: "2026-03-13", hour: 9, seconds: 600, projectId: small },
    { userId: teammate, date: MONDAY, hour: 9, seconds: 36_000, projectId: web, billable: true },
  ]);
}

const total = (page: Page) => page.getByTestId("summary-total");
const days = (page: Page) => page.getByTestId("my-week-day").getByRole("cell");
const projects = (page: Page) => page.getByTestId("my-week-project");

test("my week: the sidebar opens this week, which says it is empty and links to the tracker", async ({ page }) => {
  await page.goto("/tracker");
  await page.getByTestId("sidebar").getByRole("link", { name: "My week" }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page).toHaveTitle("My week · Hourglass");
  await expect(page.getByRole("heading", { level: 1, name: "My week" })).toBeVisible();
  const monday = startOfWeekDate(localDate(new Date(), timeZone), 1);
  const fmt = createFormatter({ ...DEFAULT_PREFERENCES, timeZone });
  await expect(page.getByTestId("week-label")).toHaveText(`${fmt.date(monday)} – ${fmt.date(addDays(monday, 6), { year: true })}`);
  const empty = page.getByTestId("my-week-empty");
  await expect(empty).toContainText("No time tracked in this week");
  await expect(page.getByTestId("my-week-days")).toHaveCount(0);
  await empty.getByRole("link", { name: "Open Time tracker" }).click();
  await expect(page).toHaveURL(/\/tracker$/);
});

test("my week: the caller's own totals, days and five projects, which are the Summary report's", async ({ page, db, workspace, addMember }) => {
  const ada = await addMember("Ada Member");
  await seedWeek(db, workspace, ada.userId);
  await page.goto(WEEK);

  await expect(page.getByTestId("week-label")).toHaveText("Mar 9 – Mar 15, 2026");
  await expect(total(page)).toHaveText("6:00:00");
  await expect(page.getByTestId("summary-billable")).toHaveText("3:30:00");
  await expect(days(page)).toHaveText(["2:20:00", "2:00:00", "0:40:00", "0:50:00", "0:10:00", "", ""]);
  await expect(projects(page)).toHaveCount(5);
  await expect(projects(page).getByRole("rowheader")).toContainText(["Quarterly report", "Website redesign", "Brand guidelines", "(No project)", "Internal admin"]);
  await expect(projects(page).nth(0).getByRole("cell")).toHaveText(["2:00:00", "33.3%"]);
  await expect(projects(page).nth(0)).toContainText("Acme Co");

  await page.goto(`/reports/summary?from=${MONDAY}&to=2026-03-15&team=${workspace.userId}`);
  await expect(total(page)).toHaveText("6:00:00");
  await expect(page.getByTestId("summary-billable")).toHaveText("3:30:00");
  await expect(page.getByTestId("summary-group-row").first()).toContainText("Quarterly report");
});

test("my week: previous and next are links, work from the keyboard, and 'This week' leaves the date out", async ({ page, db, workspace }) => {
  await seed(db, workspace.id, [{ userId: workspace.userId, date: "2026-03-02", hour: 9, seconds: 900 }]);
  await page.goto(WEEK);
  await expect(page.getByTestId("my-week-empty")).toBeVisible();
  await dateField(page).focus();
  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Previous week" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/dashboard\?week=2026-03-02$/);
  await expect(total(page)).toHaveText("0:15:00");
  await page.getByRole("link", { name: "Next week" }).click();
  await expect(page).toHaveURL(/\/dashboard\?week=2026-03-09$/);
  await page.reload();
  await expect(page.getByTestId("week-label")).toHaveText("Mar 9 – Mar 15, 2026");

  await dateField(page).click();
  await page.getByRole("button", { name: "This week", exact: true }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
});

test("my week: a running timer is not counted, and today's row is marked", async ({ page, db, workspace }) => {
  const today = localDate(new Date(), timeZone);
  await seed(db, workspace.id, [
    { userId: workspace.userId, date: today, hour: 0, seconds: 60 },
    { userId: workspace.userId, date: today, hour: 0, seconds: null },
  ]);
  await page.goto("/dashboard");
  await expect(total(page)).toHaveText("0:01:00");
  await expect(page.locator('[data-testid="my-week-day"] [aria-current="date"]')).toHaveText(createFormatter({ ...DEFAULT_PREFERENCES, timeZone }).date(today, { weekday: true }));
  await expect(page.getByText("A running timer isn't included until you stop it.")).toBeVisible();
});

test("my week: the week start, dates and durations follow the profile", async ({ page, db, workspace }) => {
  await db`update "user" set week_start = 'sunday', date_format = 'DD/MM/YYYY', duration_format = 'decimal' where id = ${workspace.userId}`;
  await seed(db, workspace.id, [{ userId: workspace.userId, date: "2026-03-08", hour: 9, seconds: 5400 }]);
  await page.goto("/dashboard?week=2026-03-11");
  const fmt = createFormatter({ ...DEFAULT_PREFERENCES, timeZone, weekStart: "sunday", dateFormat: "DD/MM/YYYY", durationFormat: "decimal" });
  await expect(page.getByTestId("week-label")).toHaveText("8 Mar – 14 Mar 2026");
  await expect(page.getByTestId("my-week-day").first().getByRole("rowheader")).toHaveText("Sun, 8 Mar");
  await expect(total(page)).toHaveText(fmt.duration(5400));
  await expect(days(page).first()).toHaveText(fmt.duration(5400));
});

async function noSidewaysScroll(page: Page) {
  // The tables too: they are not named scroll regions, so a column pushed out of one could not be reached by keyboard.
  const boxes = await page.evaluate(() =>
    [document.documentElement, document.querySelector("main")!, ...document.querySelectorAll("main [data-slot=table-container]")].map((el) => ({ tag: el.tagName, over: el.scrollWidth - el.clientWidth })),
  );
  expect(boxes.length).toBe(4);
  for (const { tag, over } of boxes) expect(over, `<${tag.toLowerCase()}> scrolls sideways`).toBeLessThanOrEqual(0);
}

for (const width of [320, 375]) {
  test(`my week: nothing scrolls sideways at ${width}px, long names and a wide font too`, async ({ page, db, workspace }) => {
    const long = "Extraordinarily Long Name For Layout Testing Of The Week Page";
    const [project] = await addProjects(db, workspace.id, [`${long} Project`], `${long} Client`);
    await seed(db, workspace.id, [{ userId: workspace.userId, date: MONDAY, hour: 0, seconds: 86_000, projectId: project }]);
    await page.setViewportSize({ width, height: 812 });
    await page.goto(WEEK);
    await expect(total(page)).toBeVisible();
    await noSidewaysScroll(page);
    await page.evaluate(() => {
      document.documentElement.style.fontFamily = 'Verdana, "DejaVu Sans", sans-serif';
    });
    await noSidewaysScroll(page);
  });
}

const box = (locator: Locator) => shownBox(locator).then(({ x, y, width, height }) => [x, y, width, height].map(Math.round));

for (const size of [
  { width: 1440, height: 800 },
  { width: 375, height: 812 },
]) {
  test(`my week: the loading state has the page's shape and nothing moves on reveal at ${size.width}px`, async ({ page, db, workspace, addMember }) => {
    const ada = await addMember("Ada Member");
    await seedWeek(db, workspace, ada.userId);
    // This week's page is loaded, so the seeded week is moved onto it.
    const shift = (Date.parse(startOfWeekDate(localDate(new Date(), timeZone), 1)) - Date.parse(MONDAY)) / 1000;
    await db`update time_entries set started_at = started_at + make_interval(secs => ${shift}), ended_at = ended_at + make_interval(secs => ${shift}) where workspace_id = ${workspace.id}`;
    // The router prefetches the sidebar's link while the sidebar shows, so the narrow size is set after that.
    const prefetched = page.waitForResponse((r) => {
      const headers = r.request().headers();
      return new URL(r.url()).pathname === "/dashboard" && Boolean(headers["next-router-prefetch"]) && !headers["next-router-segment-prefetch"];
    });
    await page.goto("/tracker");
    await prefetched;
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("timer-bar")).toBeVisible();
    await page.setViewportSize(size);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    await page.route(
      (url) => url.pathname === "/dashboard",
      async (route) => {
        const headers = route.request().headers();
        if (headers["rsc"] !== "1" || headers["next-router-prefetch"]) return route.continue();
        await gate;
        await route.continue().catch(() => {});
      },
    );
    await page.locator('a[href="/dashboard"]').first().dispatchEvent("click");

    const skeleton = page.getByTestId("loading-skeleton");
    await expect(skeleton).toContainText("Loading your week");
    const cards = skeleton.locator(":scope > div.grid > div");
    const before = [await box(cards.nth(0)), await box(cards.nth(1))];
    release();
    await expect(total(page)).toBeVisible();
    await expect(skeleton).toBeHidden();
    const after = [await box(page.getByTestId("my-week-days")), await box(page.getByTestId("my-week-projects"))];
    // The projects card is as tall as the week has projects, so only its place and width are the skeleton's.
    for (const [card, edges] of after.entries()) {
      for (const [edge, value] of edges.slice(0, card === 0 ? 4 : 3).entries()) expect(Math.abs(value - before[card]![edge]!), `card ${card}, ${["x", "y", "width", "height"][edge]}`).toBeLessThanOrEqual(2);
    }
  });
}
