// CLK-23, CLK-391: the reports' export buttons in the browser. Entries sit in last week at fixed UTC hours, so nothing here depends on
// the time of day the run happens.
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import type postgres from "postgres";
import { addDays, localDate, startOfWeekDate } from "../../src/lib/time";
import { expect, SIGNED_OUT, test, type Workspace } from "./fixtures/account";
import { exportButton, holdRsc, shownBox } from "./helpers";

test.use({ timezoneId: "UTC" });

const monday = () => addDays(startOfWeekDate(localDate(new Date(), "UTC"), 1), -7);
const lastWeek = () => `from=${monday()}&to=${addDays(monday(), 6)}`;

async function exportCsv(page: Page) {
  const [download] = await Promise.all([page.waitForEvent("download"), exportButton(page).click()]);
  const text = await readFile(await download.path(), "utf8");
  return { name: download.suggestedFilename(), lines: text.replace(/^\uFEFF/, "").split("\r\n").slice(0, -1), bom: text.startsWith("\uFEFF") };
}

test("export: each report downloads the range and filters on screen, and a signed-out visitor gets no data", async ({ page, db, workspace, browser }) => {
  const rows = [
    { description: "Invoice me", billable: true, day: 1 },
    { description: "=1+1", billable: false, day: 2 },
  ].map(({ description, billable, day }) => {
    const start = new Date(`${addDays(monday(), day)}T09:00:00Z`);
    return {
      workspace_id: workspace.id,
      user_id: workspace.userId,
      description,
      billable,
      started_at: start,
      ended_at: new Date(start.getTime() + 3_600_000),
      duration_seconds: 3600,
    };
  });
  await db`insert into time_entries ${db(rows)}`;
  const range = `${monday()}-${addDays(monday(), 6)}`;

  await page.goto(`/reports/detailed?${lastWeek()}`);
  const detailed = await exportCsv(page);
  expect(detailed.name).toBe(`hourglass-detailed-${range}.csv`);
  expect(detailed.bom).toBe(true);
  expect(detailed.lines[0]).toBe("Date,Start,End,User,Email,Client,Project,Description,Tags,Billable,Duration (h:mm:ss),Duration (decimal hours)");
  expect(detailed.lines).toHaveLength(3);
  expect(detailed.lines[1]).toContain(",'=1+1,,No,1:00:00,1.000000");
  await expect(page).toHaveURL(/\/reports\/detailed\?/);

  // A filter chosen on the page is in the file too.
  await page.waitForLoadState("networkidle");
  await page.getByRole("combobox", { name: "Billable" }).selectOption("yes");
  await expect(page.getByTestId("detailed-row")).toHaveCount(1);
  const filtered = await exportCsv(page);
  expect(filtered.lines).toHaveLength(2);
  expect(filtered.lines[1]).toContain("Invoice me");

  await page.goto(`/reports/summary?${lastWeek()}`);
  const summary = await exportCsv(page);
  expect(summary.name).toBe(`hourglass-summary-${range}.csv`);
  expect(summary.lines.at(-1)).toBe("Total,,2:00:00,2.000000,100.0%");

  await page.goto(`/reports/weekly?${lastWeek()}`);
  const weekly = await exportCsv(page);
  expect(weekly.name).toBe(`hourglass-weekly-${range}.csv`);
  expect(weekly.lines.at(-1)).toBe("Total,,1:00:00,1:00:00,,,,,2:00:00");

  const url = new URL(`/reports/export?report=detailed&${lastWeek()}`, page.url()).href;
  const stranger = await browser.newContext(SIGNED_OUT);
  for (const cookie of [null, "forged"]) {
    if (cookie) {
      const session = (await page.context().cookies()).find((c) => c.name.endsWith("session_token"));
      await stranger.addCookies([{ ...session!, value: cookie }]);
    }
    const res = await stranger.request.get(url, { maxRedirects: 0 });
    expect(res.status()).toBe(307);
    expect(res.headers()["location"]).toContain("/login");
    expect(await res.text()).not.toContain("Invoice me");
  }
  await stranger.close();
});

// Through the real getContext(): the workspace and the membership are read from the session on every export.
test("export: a switched workspace or a removed member gets none of the earlier workspace's time", async ({ page, db, workspace }) => {
  const start = new Date(`${addDays(monday(), 1)}T09:00:00Z`);
  const [client] = await db<{ id: string }[]>`insert into clients (workspace_id, name) values (${workspace.id}, 'Globex') returning id`;
  const [project] = await db<{ id: string }[]>`insert into projects (workspace_id, name, color, client_id) values (${workspace.id}, 'Site', '#2563eb', ${client!.id}) returning id`;
  await db`insert into time_entries (workspace_id, user_id, project_id, description, started_at, ended_at, duration_seconds)
    values (${workspace.id}, ${workspace.userId}, ${project!.id}, 'First workspace work', ${start}, ${new Date(start.getTime() + 3_600_000)}, 3600)`;
  // The account keeps earlier tests' workspaces: a removed member must land in `other`, the one its link names.
  await db`delete from workspace_members where user_id = ${workspace.userId} and workspace_id <> ${workspace.id}`;
  const [other] = await db<{ id: string }[]>`insert into workspaces (name) values (${`Other ${workspace.id.slice(0, 8)}`}) returning id`;
  await db`insert into workspace_members (workspace_id, user_id, role) values (${other!.id}, ${workspace.userId}, 'member')`;
  const open = `update session set active_workspace_id = $1 where user_id = $2`;

  await page.goto(`/reports/detailed?${lastWeek()}&client=${client!.id}`);
  const link = exportButton(page);
  expect((await exportCsv(page)).lines).toHaveLength(2);
  const filtered = new URL((await link.getAttribute("href"))!, page.url()).href;
  const all = new URL(`/reports/export?report=detailed&${lastWeek()}&workspace=${workspace.id}`, page.url()).href;
  const asOther = (url: string) => url.replace(`workspace=${workspace.id}`, `workspace=${other!.id}`);
  const refused = async (url: string) => {
    const response = await page.request.get(url);
    expect(response.status()).toBe(409);
    expect(await response.text()).toBe("This link is for a workspace you are not in now. Open the report again and export it there.");
  };

  await db.unsafe(open, [other!.id, workspace.userId]);
  await refused(filtered);
  await refused(all);
  // Asked for in the workspace the person is in now, the earlier one's filters and time are not there.
  const switched = await page.request.get(asOther(filtered));
  expect(switched.status()).toBe(400);
  expect(await switched.text()).toContain("aren't available in this workspace");
  expect(await (await page.request.get(asOther(all))).text()).not.toContain("First workspace work");

  await db.unsafe(open, [workspace.id, workspace.userId]);
  expect(await (await page.request.get(all)).text()).toContain("First workspace work");
  await db`delete from workspace_members where workspace_id = ${workspace.id} and user_id = ${workspace.userId}`;
  await refused(all);
  await refused(filtered);
  const removed = await page.request.get(asOther(all));
  expect(removed.status()).toBe(200);
  expect(await removed.text()).not.toContain("First workspace work");
  expect((await page.request.get(asOther(filtered))).status()).toBe(400);
});

test("export: a wait shows on the button, and a failure is explained beside it with the report still there", async ({ page, db, workspace }) => {
  const start = new Date(`${addDays(monday(), 1)}T09:00:00Z`);
  await db`insert into time_entries (workspace_id, user_id, description, started_at, ended_at, duration_seconds)
    values (${workspace.id}, ${workspace.userId}, 'Kept on screen', ${start}, ${new Date(start.getTime() + 3_600_000)}, 3600)`;
  await page.goto(`/reports/detailed?${lastWeek()}`);
  const link = exportButton(page);
  const alert = page.getByRole("alert").filter({ hasText: /\S/ });

  // A slow refusal: one request however often it is clicked, then the server's own words.
  const refusal = "This report has 50,001 entries and an export holds up to 50,000.";
  let requests = 0;
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route("**/reports/export?**", async (route) => {
    requests += 1;
    await held;
    await route.fulfill({ status: 400, contentType: "text/plain; charset=utf-8", body: refusal });
  });
  await link.click();
  await expect(link).toHaveAttribute("aria-busy", "true");
  await expect(link).toHaveAttribute("aria-disabled", "true");
  await link.click({ force: true });
  answer();
  await expect(alert).toHaveText(refusal);
  await expect(link).not.toHaveAttribute("aria-busy");
  expect(requests).toBe(1);
  await expect(page).toHaveURL(/\/reports\/detailed\?/);
  await expect(page.getByText("Kept on screen")).toBeVisible();

  // Anything the route didn't write for people is not shown to them.
  await page.unroute("**/reports/export?**");
  await page.route("**/reports/export?**", (route) => route.fulfill({ status: 500, contentType: "text/html", body: "<h1>Internal</h1>" }));
  await link.click();
  await expect(alert).toHaveText("Couldn't export the report. Try again.");

  // The next try clears the message.
  await page.unroute("**/reports/export?**");
  expect((await exportCsv(page)).lines).toHaveLength(2);
  await expect(alert).toHaveCount(0);

  // A session that ended since the page loaded goes to the sign-in page.
  await page.context().clearCookies();
  await link.click();
  await expect(page).toHaveURL(/\/login/);
});

test("export: the weekly report's updating state is not drawn over the button", async ({ page, db, workspace }) => {
  await seedTwoProjects(db, workspace); // a week with no time has no table, so no button
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.goto(`/reports/weekly?${lastWeek()}`);
  await page.waitForLoadState("networkidle"); // the controls only work once the page has hydrated
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => url.pathname === "/reports/weekly",
    async (route) => {
      await held;
      await route.continue().catch(() => {});
    },
  );
  await page.getByRole("button", { name: "Previous week" }).click();
  const updating = page.getByText("Updating…");
  await expect(updating).toBeVisible();
  const [indicator, button] = await Promise.all([updating.boundingBox(), exportButton(page).boundingBox()]);
  expect(indicator!.y + indicator!.height).toBeLessThanOrEqual(button!.y);
  release();
});

/** `count` one-hour-or-less entries in last week, on two projects in turn, described "Entry 1" to "Entry <count>". */
async function seedTwoProjects(db: postgres.Sql, workspace: Workspace, count = 2, seconds = 3600) {
  const projects = await db<{ id: string }[]>`
    insert into projects (workspace_id, name, color) values (${workspace.id}, 'Alpha', '#2563eb'), (${workspace.id}, 'Beta', '#db2777') returning id`;
  await db`
    insert into time_entries (workspace_id, user_id, project_id, description, started_at, ended_at, duration_seconds)
    select ${workspace.id}, ${workspace.userId}, case when n % 2 = 0 then ${projects[0]!.id}::uuid else ${projects[1]!.id}::uuid end,
      'Entry ' || n, t, t + make_interval(secs => ${seconds}::int), ${seconds}::int
    from generate_series(1, ${count}::int) n
      cross join lateral (select ${`${monday()}T09:00:00Z`}::timestamptz + n * interval '1 second' as t) at`;
}

const REPORTS = [
  { report: "summary", table: "summary-table", label: "Export all 2 groups" },
  { report: "detailed", table: "detailed-table", label: "Export all 3 entries" },
  { report: "weekly", table: "weekly-grid", label: "Export all 2 groups" },
] as const;

test("export: each report's button is in its results table, not with the filters, and says what the file holds", async ({ page, db, workspace }) => {
  await seedTwoProjects(db, workspace, 3);
  for (const { report, table, label } of REPORTS) {
    await page.goto(`/reports/${report}?${lastWeek()}`);
    const button = page.getByTestId(table).getByRole("link", { name: label, exact: true });
    await expect(button, report).toBeVisible();
    await expect(exportButton(page), report).toHaveCount(1);
    await expect(page.getByRole("form", { name: "Report options" }).getByRole("link"), report).toHaveCount(0);
    // It is in the table's header: above the first column heading.
    const [at, heading] = [await shownBox(button), await shownBox(page.getByTestId(table).getByRole("columnheader").first())];
    expect(at.y + at.height, report).toBeLessThanOrEqual(heading.y);
  }

  // With no time there is no table, and so nothing to export.
  await page.goto(`/reports/detailed?from=2020-01-06&to=2020-01-12`);
  await expect(page.getByTestId("detailed-empty")).toBeVisible();
  await expect(exportButton(page)).toHaveCount(0);
});

test("export: on page 2 the button counts every entry of the report, and the file holds them all", async ({ page, db, workspace }) => {
  await seedTwoProjects(db, workspace, 120, 60);
  await page.goto(`/reports/detailed?${lastWeek()}&page=2`);
  await expect(page.getByTestId("detailed-range")).toContainText("of 120");
  await expect(page.getByTestId("detailed-row")).toHaveCount(50);
  await expect(exportButton(page)).toHaveAccessibleName("Export all 120 entries");

  const { lines } = await exportCsv(page);
  expect(lines).toHaveLength(121);
  const described = new Set(lines.slice(1).map((line) => line.match(/,(Entry \d+),/)![1]));
  expect([...described].sort()).toEqual(Array.from({ length: 120 }, (_, i) => `Entry ${i + 1}`).sort());
});

test("export: over 50,000 entries the button still counts them all, and the refusal stands beside it", async ({ page, db, workspace }) => {
  await seedTwoProjects(db, workspace, 50_001, 1);
  await page.goto(`/reports/detailed?${lastWeek()}&page=2`);
  const button = exportButton(page);
  await expect(button).toHaveAccessibleName("Export all 50,001 entries");
  await page.waitForLoadState("networkidle"); // before hydration a click is a plain link

  let saved = 0;
  page.on("download", () => saved++);
  await button.click();
  const alert = page.getByTestId("detailed-table").getByRole("alert");
  await expect(alert).toHaveText("This report has 50,001 entries and an export holds up to 50,000. Choose a shorter date range or add filters.", { timeout: 20_000 });
  const [at, said] = [await shownBox(button), await shownBox(alert)];
  expect(said.y, "under the button").toBeGreaterThanOrEqual(at.y + at.height);
  expect(said.y - (at.y + at.height), "and close to it").toBeLessThan(24);
  expect(said.x + said.width, "ending where it ends").toBeCloseTo(at.x + at.width, 0);
  await expect(button).toHaveAccessibleName("Export all 50,001 entries");
  expect(saved).toBe(0);
});

for (const { report } of REPORTS) {
  test(`export: while a filter change loads, the ${report} report's button cannot ask for the previous filters`, async ({ page, db, workspace }) => {
    await seedTwoProjects(db, workspace);
    await db`update time_entries set billable = true where workspace_id = ${workspace.id}`;
    await page.goto(`/reports/${report}?${lastWeek()}`);
    await page.waitForLoadState("networkidle"); // the controls only work once the page has hydrated
    const asked: string[] = [];
    page.on("request", (request) => {
      if (request.url().includes("/reports/export")) asked.push(request.url());
    });
    const button = exportButton(page);
    await expect(button).toHaveAttribute("href", /\/reports\/export\?/);

    const release = await holdRsc(page, (pathname) => pathname === `/reports/${report}`);
    await page.getByRole("combobox", { name: "Billable" }).selectOption("yes");
    await expect(button).toHaveAttribute("aria-disabled", "true");
    await expect(button).not.toHaveAttribute("href");
    await button.click({ force: true });
    await button.press("Enter");
    release();

    await expect(button).toHaveAttribute("href", /billable=yes/);
    await expect(button).not.toHaveAttribute("aria-disabled");
    expect(asked).toEqual([]);
  });
}

test("export: a description still being typed is applied before anything can be exported", async ({ page, db, workspace }) => {
  await seedTwoProjects(db, workspace);
  await page.goto(`/reports/detailed?${lastWeek()}`);
  await page.waitForLoadState("networkidle");
  const release = await holdRsc(page, (pathname) => pathname === "/reports/detailed");
  const asked: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/reports/export")) asked.push(request.url());
  });
  // Clicking the button leaves the box, which applies what was typed before the click can reach the old link.
  await page.getByLabel("Description contains").fill("Entry 1");
  await exportButton(page).click();
  await expect(exportButton(page)).toHaveAttribute("aria-disabled", "true");
  release();
  await expect(exportButton(page)).toHaveAccessibleName("Export 1 entry");
  expect(asked.filter((url) => !url.includes("description="))).toEqual([]);
});

test("export: on a phone the button is an icon with the same name, inside the table's header", async ({ page, db, workspace }) => {
  await seedTwoProjects(db, workspace, 3);
  await page.setViewportSize({ width: 375, height: 812 });
  for (const { report, table, label } of REPORTS) {
    await page.goto(`/reports/${report}?${lastWeek()}`);
    const button = page.getByTestId(table).getByRole("link", { name: label, exact: true });
    const [at, card] = [await shownBox(button), await shownBox(page.getByTestId(table))];
    expect(at.width, report).toBeLessThanOrEqual(40);
    expect(at.x + at.width, report).toBeLessThanOrEqual(card.x + card.width);
    expect(at.y - card.y, `${report}: on the header's first line`).toBeLessThan(24);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), report).toBeLessThanOrEqual(375);
  }
});
