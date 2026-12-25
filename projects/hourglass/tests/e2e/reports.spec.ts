import type postgres from "postgres";
import { addDays, localDate, startOfLocalDay } from "../../src/lib/time";
import { expect, SIGNED_OUT, test, type Workspace } from "./fixtures/account";
import { dateField, pickPreset, pickRange, typeDates } from "./helpers";

// The server's clock can't be faked, so the user lives where today isn't Monday (the week start) and yesterday falls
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

const at = (date: string, hour: number) => new Date(startOfLocalDay(date, timeZone).getTime() + hour * 3_600_000);

async function seedProjects(sql: postgres.Sql, workspace: Workspace) {
  const [acme, globex] = await sql<{ id: string }[]>`insert into clients (workspace_id, name) values (${workspace.id}, 'Acme Co'), (${workspace.id}, 'Globex') returning id`;
  const [web, brand, report] = await sql<{ id: string }[]>`
    insert into projects (workspace_id, client_id, name, color) values
      (${workspace.id}, ${acme!.id}, 'Website redesign', '#2563eb'),
      (${workspace.id}, ${acme!.id}, 'Brand guidelines', '#db2777'),
      (${workspace.id}, ${globex!.id}, 'Quarterly report', '#16a34a') returning id`;
  return { web: web!.id, brand: brand!.id, report: report!.id };
}

type Seed = { userId: string; workspaceId: string; start: Date; seconds: number; projectId?: string | null; billable?: boolean; description?: string };
async function seedEntries(sql: postgres.Sql, entries: Seed[]) {
  const rows = entries.map((e) => ({
    workspace_id: e.workspaceId,
    user_id: e.userId,
    project_id: e.projectId ?? null,
    description: e.description ?? "",
    billable: e.billable ?? false,
    started_at: e.start,
    ended_at: new Date(e.start.getTime() + e.seconds * 1000),
    duration_seconds: e.seconds,
  }));
  await sql`insert into time_entries ${sql(rows)}`;
}

test("reports: the sidebar link lands on the Summary tab", async ({ page }) => {
  await page.goto("/tracker");
  await page.getByRole("link", { name: "Reports" }).click();
  await expect(page).toHaveURL(/\/reports\/summary$/);
  await expect(page).toHaveTitle("Summary report · Hourglass");
  await expect(page.getByRole("heading", { level: 1, name: "Reports" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Summary" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("link", { name: "Detailed" })).toHaveAttribute("href", "/reports/detailed");
  await expect(page.getByRole("link", { name: "Weekly" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Reports" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("summary-empty")).toBeVisible();
  await expect(dateField(page)).toHaveAttribute("data-preset", "thisWeek");
});

test("reports: /reports redirects to /reports/summary", async ({ page }) => {
  await page.goto("/reports");
  await expect(page).toHaveURL(/\/reports\/summary$/);
});

test("reports: GET /reports answers a real 307 to /reports/summary, before any page streams", async ({ request }) => {
  const res = await request.get("/reports", { maxRedirects: 0 });
  expect(res.status()).toBe(307);
  expect(new URL(res.headers().location ?? "", "http://x").pathname).toBe("/reports/summary");
});

test("reports: this week by project adds up to the tracker's week total, to the second", async ({ page, db, workspace }) => {
  const projects = await seedProjects(db, workspace);
  const today = localDate(new Date(), timeZone);
  const yesterday = addDays(today, -1);
  const mine = { userId: workspace.userId, workspaceId: workspace.id };
  await seedEntries(db, [
    { ...mine, start: at(today, 9), seconds: 3600 + 7, projectId: projects.web, billable: true },
    { ...mine, start: at(yesterday, 9), seconds: 1800 + 3, projectId: projects.report },
    { ...mine, start: at(yesterday, 13), seconds: 600 + 9 },
  ]);

  await page.goto("/tracker");
  const trackerTotal = await page.getByTestId("week-total").first().innerText();
  expect(trackerTotal).toBe("1:40:19");

  await page.goto("/reports/summary");
  await expect(dateField(page)).toHaveAttribute("data-preset", "thisWeek");
  await expect(page.getByTestId("summary-total")).toHaveText(trackerTotal);
  await expect(page.getByTestId("summary-billable")).toHaveText("1:00:07");
  const rows = page.getByTestId("summary-group-row");
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText("Website redesign");
  await expect(rows.nth(0).getByTestId("summary-duration")).toHaveText("1:00:07");
  await expect(rows.nth(0)).toContainText("59.9%");
  await expect(rows.nth(1).getByTestId("summary-duration")).toHaveText("0:30:03");
  await expect(rows.nth(2)).toContainText("(No project)");
  await expect(rows.nth(2).getByTestId("summary-duration")).toHaveText("0:10:09");
  await expect(page.getByText("A running timer isn't included until you stop it.")).toBeVisible();
});

test("reports: group by client then user shows nested rows, and the URL state survives a reload", async ({ page, db, workspace, addMember }) => {
  const projects = await seedProjects(db, workspace);
  const ada = await addMember("Ada Member");
  const today = localDate(new Date(), timeZone);
  await seedEntries(db, [
    { userId: workspace.userId, workspaceId: workspace.id, start: at(today, 9), seconds: 3600 + 7, projectId: projects.web, billable: true },
    { userId: workspace.userId, workspaceId: workspace.id, start: at(today, 13), seconds: 1800 + 3, projectId: projects.report },
    { userId: ada.userId, workspaceId: workspace.id, start: at(today, 11), seconds: 5400 + 1, projectId: projects.brand, billable: true },
  ]);

  await page.goto("/reports/summary");
  await page.waitForLoadState("networkidle"); // the controls only work once the page has hydrated
  await expect(page.getByTestId("summary-total")).toHaveText("3:00:11");
  await expect(page.getByTestId("summary-billable")).toHaveText("2:30:08");
  await page.getByLabel("Group by").selectOption("client");
  await page.getByLabel("Then by").selectOption("user");
  await expect(page).toHaveURL(/group=client&sub=user/);
  const acme = page.getByTestId("summary-group-row").filter({ hasText: "Acme Co" });
  await expect(acme.getByTestId("summary-duration")).toHaveText("2:30:08");
  await expect(page.getByTestId("summary-child-row")).toHaveCount(0);
  await acme.getByRole("button").click();
  const nested = page.getByTestId("summary-child-row");
  await expect(nested).toHaveCount(2);
  await expect(nested.filter({ hasText: "Ada Member" }).getByTestId("summary-duration")).toHaveText("1:30:01");
  await expect(nested.filter({ hasText: "E2E Owner" }).getByTestId("summary-duration")).toHaveText("1:00:07");

  const url = page.url();
  await page.reload();
  expect(page.url()).toBe(url);
  await expect(page.getByLabel("Group by")).toHaveValue("client");
  await expect(page.getByLabel("Then by")).toHaveValue("user");
  await expect(page.getByTestId("summary-total")).toHaveText("3:00:11");
});

test("reports: a custom range from the URL and from the pickers shows the same report", async ({ page, db, workspace }) => {
  const projects = await seedProjects(db, workspace);
  await seedEntries(db, [
    { userId: workspace.userId, workspaceId: workspace.id, start: at("2026-03-10", 10), seconds: 7200, projectId: projects.web },
    { userId: workspace.userId, workspaceId: workspace.id, start: at("2026-03-12", 23), seconds: 1800, projectId: projects.web },
    { userId: workspace.userId, workspaceId: workspace.id, start: at("2026-03-13", 0), seconds: 900, projectId: projects.web },
  ]);
  await page.goto("/reports/summary?from=2026-03-09&to=2026-03-12&group=project");
  await expect(page.getByTestId("summary-total")).toHaveText("2:30:00");
  await expect(dateField(page)).toHaveAttribute("data-preset", "custom");

  await page.goto("/reports/summary");
  await page.waitForLoadState("networkidle"); // the controls only work once the page has hydrated
  await pickRange(page, "2026-03-09", "2026-03-13");
  await expect(page).toHaveURL(/from=2026-03-09&to=2026-03-13&group=project/);
  await expect(page.getByTestId("summary-total")).toHaveText("2:45:00");

  await pickPreset(page, "Last month");
  await expect(page).toHaveURL(/from=\d{4}-\d{2}-01&to=\d{4}-\d{2}-\d{2}&group=project/);
});

test("reports: From and To typed two years back show that range", async ({ page, db, workspace }) => {
  await seedEntries(db, [{ userId: workspace.userId, workspaceId: workspace.id, start: at("2024-03-10", 10), seconds: 3600 }]);
  await page.goto("/reports/summary");
  await page.waitForLoadState("networkidle"); // the controls only work once the page has hydrated
  await typeDates(page, { From: "2024-03-01", To: "2024-03-31" });
  await expect(page).toHaveURL(/from=2024-03-01&to=2024-03-31/);
  await expect(dateField(page)).toHaveAttribute("data-from", "2024-03-01");
  await expect(page.getByTestId("summary-total")).toHaveText("1:00:00");
});

test("reports: signed out, /reports goes via /reports/summary to the login page and keeps the way back", async ({ browser }) => {
  const signedOut = await browser.newContext(SIGNED_OUT);
  const page = await signedOut.newPage();
  await page.goto("/reports");
  await expect(page).toHaveURL(/\/login\?next=%2Freports%2Fsummary$/);
  await expect(page.getByRole("button", { name: "Log in" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Reports" })).toHaveCount(0);
  await signedOut.close();
});
