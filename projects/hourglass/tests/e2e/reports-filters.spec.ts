// CLK-20: the filter bar on the Summary report.
import type postgres from "postgres";
import { addDays, localDate, startOfLocalDay, startOfWeekDate } from "../../src/lib/time";
import { expect, test, type Workspace } from "./fixtures/account";

const timeZone = "UTC";
test.use({ timezoneId: timeZone });

/** Last week, so every seeded day is in the past whenever the test runs. */
const monday = addDays(startOfWeekDate(localDate(new Date(), timeZone), 1), -7);
const WEEK = `/reports/summary?from=${monday}&to=${addDays(monday, 6)}&group=client`;

async function seedTwoClients(db: postgres.Sql, workspace: Workspace) {
  const client = async (name: string) => (await db<{ id: string }[]>`insert into clients (workspace_id, name) values (${workspace.id}, ${name}) returning id`)[0]!.id;
  const project = async (name: string, clientId: string) =>
    (await db<{ id: string }[]>`insert into projects (workspace_id, client_id, name, color) values (${workspace.id}, ${clientId}, ${name}, '#2563eb') returning id`)[0]!.id;
  const web = await project("Website", await client("Acme"));
  const app = await project("Mobile app", await client("Globex"));
  const entry = (day: number, seconds: number, projectId: string | null, billable: boolean, description: string) => {
    const started = new Date(startOfLocalDay(addDays(monday, day), timeZone).getTime() + 9 * 3_600_000);
    return {
      workspace_id: workspace.id,
      user_id: workspace.userId,
      project_id: projectId,
      billable,
      description,
      started_at: started,
      ended_at: new Date(started.getTime() + seconds * 1000),
      duration_seconds: seconds,
    };
  };
  await db`insert into time_entries ${db([entry(0, 5400, web, true, "Homepage"), entry(1, 1800, web, false, "Standup"), entry(2, 3600, app, true, "Release"), entry(3, 900, null, false, "Admin")])}`;
}

test("reports: filtering to one client gives that client's row as the total, and a reload keeps it", async ({ page, db, workspace }) => {
  await seedTwoClients(db, workspace);
  await page.goto(WEEK);
  await page.waitForLoadState("networkidle");
  const rows = page.getByTestId("summary-group-row");
  const total = page.getByTestId("summary-total");
  await expect(total).toHaveText("3:15:00");
  const acme = await rows.filter({ hasText: "Acme" }).getByTestId("summary-duration").innerText();

  await page.getByTestId("filter-client").click();
  await page.getByRole("combobox", { name: "Search clients" }).fill("acm");
  await expect(page.getByRole("listbox", { name: "Search clients" }).getByRole("option")).toHaveCount(1);
  await page.getByRole("option", { name: "Acme" }).click();
  await expect(total).toHaveText(acme);
  await expect(rows).toHaveCount(1);
  await expect(page).toHaveURL(/client=[\w-]{22}(&|$)/);
  await expect(page.getByTestId("chart-bar")).toHaveCount(7);

  await page.reload();
  await expect(total).toHaveText(acme);
  await expect(page.getByRole("button", { name: "Client, 1 selected" })).toBeVisible();

  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(total).toHaveText("3:15:00");
  await expect(page).toHaveURL(new RegExp(`from=${monday}&to=${addDays(monday, 6)}&group=client$`));
  await expect(page.getByRole("button", { name: "Clear filters" })).toHaveCount(0);
});

test("reports: description, billable and (none) narrow the report together, and nothing matching says so", async ({ page, db, workspace }) => {
  await seedTwoClients(db, workspace);
  await page.goto(WEEK);
  await page.waitForLoadState("networkidle");
  const total = page.getByTestId("summary-total");

  await page.getByLabel("Description contains").fill("home");
  await expect(total).toHaveText("1:30:00");
  await expect(page).toHaveURL(/description=home/);
  await page.getByLabel("Description contains").fill("");
  await expect(total).toHaveText("3:15:00");

  await page.getByLabel("Billable", { exact: true }).selectOption("no");
  await expect(total).toHaveText("0:45:00");
  await page.getByTestId("filter-project").click();
  await page.getByRole("option", { name: "(No project)" }).click();
  await expect(total).toHaveText("0:15:00");
  await page.keyboard.press("Escape");
  await page.getByLabel("Group by").selectOption("project");
  await expect(page).toHaveURL(/group=project&project=none&billable=no/);
  await expect(total).toHaveText("0:15:00");

  await page.getByLabel("Description contains").fill("no such words");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("summary-empty")).toContainText("No time matches these filters");
});
