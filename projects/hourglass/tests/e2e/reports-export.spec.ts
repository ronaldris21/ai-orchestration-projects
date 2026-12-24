// CLK-23: the Export CSV buttons in the browser. Entries sit in last week at fixed UTC hours, so nothing here depends on
// the time of day the run happens.
import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { addDays, localDate, startOfWeekDate } from "../../src/lib/time";
import { expect, SIGNED_OUT, test } from "./fixtures/account";

test.use({ timezoneId: "UTC" });

const monday = () => addDays(startOfWeekDate(localDate(new Date(), "UTC"), 1), -7);
const lastWeek = () => `from=${monday()}&to=${addDays(monday(), 6)}`;

async function exportCsv(page: Page) {
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Export CSV" }).click()]);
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
  const [other] = await db<{ id: string }[]>`insert into workspaces (name) values (${`Other ${workspace.id.slice(0, 8)}`}) returning id`;
  await db`insert into workspace_members (workspace_id, user_id, role) values (${other!.id}, ${workspace.userId}, 'member')`;
  const open = `update session set active_workspace_id = $1 where user_id = $2`;

  await page.goto(`/reports/detailed?${lastWeek()}&client=${client!.id}`);
  const link = page.getByRole("link", { name: "Export CSV" });
  expect((await exportCsv(page)).lines).toHaveLength(2);
  const filtered = new URL((await link.getAttribute("href"))!, page.url()).href;
  const all = new URL(`/reports/export?report=detailed&${lastWeek()}`, page.url()).href;

  await db.unsafe(open, [other!.id, workspace.userId]);
  const switched = await page.request.get(filtered);
  expect(switched.status()).toBe(400);
  expect(await switched.text()).toContain("aren't available in this workspace");
  expect(await (await page.request.get(all)).text()).not.toContain("First workspace work");

  await db.unsafe(open, [workspace.id, workspace.userId]);
  expect(await (await page.request.get(all)).text()).toContain("First workspace work");
  await db`delete from workspace_members where workspace_id = ${workspace.id} and user_id = ${workspace.userId}`;
  const removed = await page.request.get(all);
  expect(removed.status()).toBe(200);
  expect(await removed.text()).not.toContain("First workspace work");
  expect((await page.request.get(filtered)).status()).toBe(400);
});
