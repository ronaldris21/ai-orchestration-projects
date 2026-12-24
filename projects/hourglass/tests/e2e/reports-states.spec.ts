// CLK-206: the Summary report's loading skeleton, its updating state, the small-screen filter grid and the empty action.
import type { Locator, Page } from "@playwright/test";
import type postgres from "postgres";
import { addDays, localDate, startOfLocalDay } from "../../src/lib/time";
import { expect, test, type Workspace } from "./fixtures/account";

const timeZone = "UTC";
test.use({ timezoneId: timeZone });

const SIZES = [
  { name: "1440", width: 1440, height: 800 },
  { name: "375", width: 375, height: 812 },
] as const;

async function seedReport(db: postgres.Sql, workspace: Workspace) {
  const [client] = await db<{ id: string }[]>`insert into clients (workspace_id, name) values (${workspace.id}, 'Acme Co') returning id`;
  const [project] = await db<{ id: string }[]>`insert into projects (workspace_id, client_id, name, color) values (${workspace.id}, ${client!.id}, 'Website redesign', '#2563eb') returning id`;
  const day = localDate(new Date(), timeZone);
  const entry = (offset: number, seconds: number, projectId: string | null) => {
    const started = new Date(startOfLocalDay(addDays(day, offset), timeZone).getTime() + 9 * 3_600_000);
    return {
      workspace_id: workspace.id,
      user_id: workspace.userId,
      project_id: projectId,
      description: "",
      billable: false,
      started_at: started,
      ended_at: new Date(started.getTime() + seconds * 1000),
      duration_seconds: seconds,
    };
  };
  await db`insert into time_entries ${db([entry(0, 7200, project!.id), entry(0, 1800, null), entry(-7, 3600, project!.id)])}`;
}

/** Holds every non-prefetch RSC request for `path` until `release()`. */
async function holdRsc(page: Page, matches: (pathname: string) => boolean) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => matches(url.pathname),
    async (route) => {
      const headers = route.request().headers();
      if (headers["rsc"] !== "1" || headers["next-router-prefetch"]) return route.continue();
      await gate;
      await route.continue().catch(() => {});
    },
  );
  return release;
}

type Box = { x: number; y: number; width: number; height: number };
/**
 * `boundingBox()` answers at once, with null for an element that is in the document but not shown yet, such as a streamed
 * part of the page React has not revealed when `goto` returns. So wait until it shows.
 */
async function shownBox(locator: Locator): Promise<Box> {
  await expect(locator).toBeVisible();
  const found = await locator.boundingBox();
  if (!found) throw new Error(`${locator} has no box`);
  return found;
}
const box = (page: Page, testId: string) => shownBox(page.getByTestId(testId).first());
async function boxes(page: Page) {
  const title = await shownBox(page.getByRole("heading", { level: 1, name: "Reports" }));
  const tabs = await shownBox(page.getByRole("navigation", { name: "Report type" }));
  return { title, tabs, filters: await box(page, "summary-filters"), totals: await box(page, "summary-totals") };
}
function expectSameBoxes(a: Record<string, Box>, b: Record<string, Box>) {
  for (const name of Object.keys(a)) {
    for (const edge of ["x", "y", "width", "height"] as const) {
      expect(Math.abs(a[name]![edge] - b[name]![edge]), `${name}.${edge}`).toBeLessThanOrEqual(1);
    }
  }
}

for (const size of SIZES) {
  test(`reports: the route skeleton is the Reports page's shape and nothing moves on reveal at ${size.name}`, async ({ page, db, workspace }) => {
    await seedReport(db, workspace);
    await page.setViewportSize(size);
    const prefetched = page.waitForResponse((r) => r.request().headers()["next-router-prefetch"] !== undefined && r.url().includes("/reports"));
    await page.goto("/tracker");
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => (window as unknown as { next: { router: { prefetch(href: string): void } } }).next.router.prefetch("/reports"));
    await prefetched;
    await page.waitForTimeout(300);
    const release = await holdRsc(page, (pathname) => pathname === "/reports" || pathname === "/reports/summary");
    await page.evaluate(() => (window as unknown as { next: { router: { push(href: string): void } } }).next.router.push("/reports"));

    const skeleton = page.getByTestId("loading-skeleton");
    await expect(skeleton).toBeVisible();
    await expect(skeleton).toContainText("Loading report");
    await expect(page.getByTestId("summary-skeleton-table")).toBeVisible();
    const before = await boxes(page);
    const tableBefore = await box(page, "summary-skeleton-table");

    release();
    await expect(page.getByTestId("summary-total")).toBeVisible();
    await expect(skeleton).toBeHidden();
    expectSameBoxes(before, await boxes(page));
    const tableAfter = await box(page, "summary-table");
    expect(Math.abs(tableAfter.y - tableBefore.y)).toBeLessThanOrEqual(1);
    expect(Math.abs(tableAfter.width - tableBefore.width)).toBeLessThanOrEqual(1);
  });
}

test("reports: a slow filter change dims the results after 200ms, says it is updating, and shifts nothing", async ({ page, db, workspace }) => {
  await seedReport(db, workspace);
  await page.goto("/reports/summary");
  await page.waitForLoadState("networkidle");
  const results = page.getByTestId("summary-results");
  await expect(page.getByTestId("summary-total")).toHaveText("2:30:00");
  const resting = await boxes(page);
  const tableRest = await box(page, "summary-table");
  await expect(results).toHaveCSS("opacity", "1");
  await expect(page.getByText("Updating…")).toBeHidden();

  const release = await holdRsc(page, (pathname) => pathname === "/reports/summary");
  await page.getByLabel("Date range").selectOption("lastWeek");

  await expect(results).toHaveAttribute("aria-busy", "true");
  await expect(page.getByRole("form", { name: "Report options" })).not.toHaveAttribute("aria-busy", /.*/);
  await expect(results).toHaveCSS("opacity", "0.6");
  await expect(page.getByText("Updating…")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Updating report" })).toHaveCount(1);
  expectSameBoxes(resting, await boxes(page));
  expect(await box(page, "summary-table")).toEqual(tableRest);
  expect(await page.getByLabel("Date range").isEnabled()).toBe(true);

  release();
  await expect(page.getByTestId("summary-total")).toHaveText("1:00:00");
  await expect(results).toHaveCSS("opacity", "1");
  await expect(results).not.toHaveAttribute("aria-busy", /.*/);
  await expect(page.getByText("Updating…")).toBeHidden();
  await expect(page.getByRole("status").filter({ hasText: "Updating report" })).toHaveCount(0);
  expectSameBoxes(resting, await boxes(page));
});

test("reports: nothing is drawn while a filter change answers within 200ms", async ({ page, db, workspace }) => {
  await seedReport(db, workspace);
  // The page's clock is the test's: whether the answer beat the 200ms must not depend on how fast this machine is.
  await page.clock.install();
  await page.goto("/reports/summary");
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => {
    const w = window as unknown as { __sawUpdating: boolean };
    w.__sawUpdating = false;
    const look = () => {
      const results = document.querySelector("[data-testid=summary-results]");
      if (results && (getComputedStyle(results).opacity !== "1" || document.body.innerText.includes("Updating…"))) w.__sawUpdating = true;
    };
    new MutationObserver(look).observe(document.body, { attributes: true, childList: true, subtree: true, characterData: true });
    setInterval(look, 10);
  });
  const release = await holdRsc(page, (pathname) => pathname === "/reports/summary");
  await page.clock.pauseAt(Date.now() + 60_000);
  await page.getByLabel("Date range").selectOption("lastWeek");
  await expect(page.getByTestId("summary-results")).toHaveAttribute("aria-busy", "true");
  await page.clock.runFor(199);
  release();
  await expect(page.getByTestId("summary-total")).toHaveText("1:00:00");
  await page.clock.runFor(400);
  expect(await page.evaluate(() => (window as unknown as { __sawUpdating: boolean }).__sawUpdating)).toBe(false);
});

for (const width of [375, 768]) {
  test(`reports: at ${width} the filter bar is a two-column grid with every control filling its cell`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/reports/summary");
    const form = await shownBox(page.getByRole("form", { name: "Report options" }));
    const field = (label: string) => shownBox(page.getByLabel(label));
    const [range, from, to, group, sub] = await Promise.all(["Date range", "From", "To", "Group by", "Then by"].map(field));
    expect(range!.width).toBeCloseTo(form.width, 0);
    expect(from!.y).toBeCloseTo(to!.y, 0);
    expect(group!.y).toBeCloseTo(sub!.y, 0);
    expect(from!.y).toBeGreaterThan(range!.y + range!.height);
    expect(group!.y).toBeGreaterThan(from!.y + from!.height);
    expect(from!.x).toBeCloseTo(range!.x, 0);
    expect(group!.x).toBeCloseTo(range!.x, 0);
    expect(from!.width).toBeCloseTo(to!.width, 0);
    expect(group!.width).toBeCloseTo(sub!.width, 0);
    expect(from!.width).toBeCloseTo(group!.width, 0);
    expect(from!.width * 2 + (to!.x - (from!.x + from!.width))).toBeCloseTo(form.width, 0);
    expect(to!.x + to!.width).toBeCloseTo(form.x + form.width, 0);
  });
}

test("reports: at 1440 the filter bar is one row", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/reports/summary");
  const tops = await Promise.all(["Date range", "From", "To", "Group by", "Then by"].map(async (label) => (await shownBox(page.getByLabel(label))).y));
  for (const top of tops) expect(top).toBeCloseTo(tops[0]!, 0);
  expect((await shownBox(page.getByLabel("From"))).width).toBeCloseTo(160, 0);
});

test("reports: the empty range offers the Time tracker", async ({ page }) => {
  await page.goto("/reports/summary");
  const empty = page.getByTestId("summary-empty");
  await expect(empty).toContainText("Pick another date range, or track time in the Time tracker.");
  const action = empty.getByRole("link", { name: "Open Time tracker" });
  await expect(action).toHaveAttribute("href", "/tracker");
  await expect(action).not.toHaveCSS("border-top-color", "rgba(0, 0, 0, 0)");
  await action.click();
  await expect(page).toHaveURL(/\/tracker$/);
});

test("reports: percentages always show one decimal", async ({ page, db, workspace }) => {
  await seedReport(db, workspace);
  await page.goto("/reports/summary");
  const rows = page.getByTestId("summary-group-row");
  await expect(rows.first()).toContainText("80.0%");
  await expect(rows.nth(1)).toContainText("20.0%");
});

async function seedLongNames(db: postgres.Sql, workspace: Workspace) {
  const [client] = await db<{ id: string }[]>`insert into clients (workspace_id, name) values (${workspace.id}, 'Acme Consulting International Holdings') returning id`;
  const [project] = await db<{ id: string }[]>`insert into projects (workspace_id, client_id, name, color) values (${workspace.id}, ${client!.id}, 'Website redesign and brand refresh programme', '#2563eb') returning id`;
  const started = new Date(startOfLocalDay(localDate(new Date(), timeZone), timeZone).getTime() + 9 * 3_600_000);
  await db`insert into time_entries (workspace_id, user_id, project_id, description, billable, started_at, ended_at, duration_seconds)
    values (${workspace.id}, ${workspace.userId}, ${project!.id}, '', false, ${started}, ${new Date(started.getTime() + 36_000_000)}, 36000)`;
}

/** How much of an element's text shows: its length scaled by visible width over full width (close enough for a proportional font). */
const visibleChars = (locator: Locator) =>
  locator.evaluate((el) => Math.floor(((el.textContent ?? "").length * el.clientWidth) / Math.max(el.scrollWidth, el.clientWidth)));

for (const width of [375, 320]) {
  test(`reports: at ${width} long names truncate inside the card, keep 8 characters and put the client on its own line`, async ({ page, db, workspace }) => {
    await seedLongNames(db, workspace);
    await page.setViewportSize({ width, height: 812 });
    await page.goto("/reports/summary");
    const card = await box(page, "summary-table");
    const inside = async (locator: Locator) => {
      const b = await shownBox(locator);
      expect(b.x, "left edge").toBeGreaterThanOrEqual(card.x - 0.5);
      expect(b.x + b.width, "right edge").toBeLessThanOrEqual(card.x + card.width + 0.5);
    };
    await inside(page.getByRole("columnheader", { name: "% of total" }));
    await inside(page.getByRole("columnheader", { name: "Duration" }));
    const row = page.getByTestId("summary-group-row").first();
    await inside(row.getByTestId("summary-duration"));
    await inside(row.getByRole("cell").last());
    await expect(row.getByText("100.0%")).toBeVisible();
    const scrolls = await page.getByTestId("summary-table").locator("[data-slot=table-container]").evaluate((el) => el.scrollWidth > el.clientWidth);
    expect(scrolls).toBe(false);

    const project = row.getByText("Website redesign and brand refresh programme");
    const client = row.getByTestId("summary-client");
    await expect(project).toHaveAttribute("title", "Website redesign and brand refresh programme");
    await expect(client).toHaveAttribute("title", "Acme Consulting International Holdings");
    const [p, c] = [await shownBox(project), await shownBox(client)];
    expect(c.y, "the client is under the project name").toBeGreaterThanOrEqual(p.y + p.height - 1);
    const indent = await client.evaluate((el) => parseFloat(getComputedStyle(el).paddingLeft));
    expect(Math.abs(c.x + indent - p.x), "aligned with the name text").toBeLessThanOrEqual(1);
    expect(await visibleChars(project)).toBeGreaterThanOrEqual(8);
    expect(await visibleChars(client)).toBeGreaterThanOrEqual(8);
  });
}

test("reports: at 375 a project and its client that fit show in full, the client under the name", async ({ page, db, workspace }) => {
  await seedReport(db, workspace);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/reports/summary");
  const row = page.getByTestId("summary-group-row").first();
  const project = row.getByText("Website redesign");
  const client = row.getByTestId("summary-client");
  await expect(client).toHaveText("Acme Co");
  // Shown first: an element that is not yet shown is 0 wide both ways, so it would pass as "not truncated".
  const [p, c] = [await shownBox(project), await shownBox(client)];
  for (const text of [project, client]) {
    expect(await text.evaluate((el) => el.scrollWidth <= el.clientWidth), "not truncated").toBe(true);
  }
  expect(c.y).toBeGreaterThanOrEqual(p.y + p.height - 1);
});

test("reports: at 1440 the Duration and % columns keep their widths", async ({ page, db, workspace }) => {
  await seedLongNames(db, workspace);
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto("/reports/summary");
  expect((await shownBox(page.getByRole("columnheader", { name: "Duration" }))).width).toBeCloseTo(144, 0);
  expect((await shownBox(page.getByRole("columnheader", { name: "% of total" }))).width).toBeCloseTo(112, 0);
});
