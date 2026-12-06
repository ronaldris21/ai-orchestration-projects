import { expect, test } from "@playwright/test";
import postgres from "postgres";
import { addDays, localDate, startOfLocalDay, startOfWeekDate } from "../../src/lib/time";
import { signUp } from "./helpers";

const dbUrl = process.env.E2E_DATABASE_URL;
if (!dbUrl) throw new Error("E2E_DATABASE_URL is not set: run e2e tests with `pnpm test:e2e`");
const sql = postgres(dbUrl, { max: 2, onnotice: () => {} });
test.afterAll(async () => {
  await sql.end();
});

// The server's clock can't be faked, so the user lives where today isn't Monday (the week start) and "Yesterday" falls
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

type Seed = { start: Date; seconds: number | null; description?: string; billable?: boolean };

async function seed(email: string, entries: Seed[]) {
  const [owner] = await sql<{ userId: string; workspaceId: string }[]>`
    select m.user_id as "userId", m.workspace_id as "workspaceId"
    from workspace_members m join "user" u on u.id = m.user_id where u.email = ${email}`;
  if (!owner) throw new Error(`no workspace for ${email}`);
  const rows = entries.map((e) => ({
    workspace_id: owner.workspaceId,
    user_id: owner.userId,
    description: e.description ?? "",
    billable: e.billable ?? false,
    started_at: e.start,
    ended_at: e.seconds === null ? null : new Date(e.start.getTime() + e.seconds * 1000),
    duration_seconds: e.seconds,
  }));
  await sql`insert into time_entries ${sql(rows)}`;
}

const at = (date: string, hour: number, minute = 0) => new Date(startOfLocalDay(date, timeZone).getTime() + (hour * 60 + minute) * 60_000);

test("entries are grouped by week and day with exact totals; a running timer is not listed", async ({ page }) => {
  const { email } = await signUp(page);
  const today = localDate(new Date(), timeZone);
  const yesterday = addDays(today, -1);
  await seed(email, [
    { start: at(today, 12), seconds: 3600, description: "Client call", billable: true },
    { start: at(yesterday, 10), seconds: 1800, description: "Code review" },
    { start: at(yesterday, 14), seconds: 900 },
    { start: new Date(Date.now() - 600_000), seconds: null, description: "Running now" },
  ]);
  await page.goto("/tracker");

  const week = page.getByTestId("entry-week").first();
  await expect(week.getByRole("heading", { level: 2 })).toHaveText("This week");
  await expect(week.getByTestId("week-total")).toHaveText("1:45:00");

  const days = week.getByTestId("entry-day");
  await expect(days).toHaveCount(2);
  await expect(days.nth(0).getByRole("heading", { level: 3 })).toHaveText("Today");
  await expect(days.nth(0).getByTestId("day-total")).toHaveText("1:00:00");
  await expect(days.nth(1).getByRole("heading", { level: 3 })).toHaveText("Yesterday");
  await expect(days.nth(1).getByTestId("day-total")).toHaveText("0:45:00");

  const call = days.nth(0).getByTestId("entry-row");
  await expect(call).toContainText("Client call");
  await expect(call).toContainText("12:00 PM – 1:00 PM");
  await expect(call.getByLabel("Billable")).toHaveText("$");
  await expect(days.nth(1).getByTestId("entry-row").nth(0)).toContainText("(no description)");
  await expect(page.getByText("Running now")).toHaveCount(0);
});

test("Load more brings in the next two older weeks", async ({ page }) => {
  const { email } = await signUp(page);
  const thisWeek = startOfWeekDate(localDate(new Date(), timeZone), 1);
  await seed(email, [
    { start: at(thisWeek, 9), seconds: 600 },
    { start: at(addDays(thisWeek, -8), 9), seconds: 1200, description: "Two weeks back" },
    { start: at(addDays(thisWeek, -21), 23), seconds: 7200, description: "Three weeks back" },
  ]);
  await page.goto("/tracker");
  await expect(page.getByTestId("entry-week")).toHaveCount(1);
  await expect(page.getByText("Two weeks back")).toHaveCount(0);

  const action = page.waitForRequest((r) => r.method() === "POST" && r.headers()["next-action"] !== undefined);
  await page.getByRole("button", { name: "Load more" }).click();
  await expect(page.getByTestId("entry-week")).toHaveCount(3);
  const real = await action;
  for (const forged of ["2026-13-01", "2026-02-31", "garbage", ""]) {
    const res = await page.request.post(real.url(), { headers: { ...real.headers(), "content-type": "text/plain;charset=UTF-8" }, data: JSON.stringify([forged]) });
    expect(res.status(), `forged week ${JSON.stringify(forged)}`).toBe(200);
    expect(await res.text()).toContain('"code":"invalid"');
  }
  await expect(page.getByText("Two weeks back")).toBeVisible();
  const lastRow = page.getByTestId("entry-row").filter({ hasText: "Three weeks back" });
  await expect(lastRow).toContainText("11:00 PM – 1:00 AM+1");
  await expect(page.getByTestId("week-total")).toHaveText(["0:10:00", "0:20:00", "2:00:00"]);
  await expect(page.getByRole("button", { name: "Load more" })).toHaveCount(0);
  await expect(page.getByTestId("entry-list-end")).toHaveText("No older entries.");
});

test("a brand-new user sees the empty state", async ({ page }) => {
  await signUp(page);
  await expect(page.getByTestId("entry-list-empty")).toHaveText("Start your first timer above, or switch to manual mode");
  await expect(page.getByRole("button", { name: "Load more" })).toHaveCount(0);
});

test("500 entries in one week render, with the week total equal to the sum of the rows", async ({ page }) => {
  const { email } = await signUp(page);
  const thisWeek = startOfWeekDate(localDate(new Date(), timeZone), 1);
  await seed(
    email,
    Array.from({ length: 500 }, (_, i) => ({ start: at(addDays(thisWeek, i % 7), 1 + Math.floor(i / 7) / 4), seconds: 60, description: `Task ${i}` })),
  );
  const started = Date.now();
  await page.goto("/tracker");
  await expect(page.getByTestId("entry-row")).toHaveCount(500);
  console.log(`500 entries: page loaded and all rows rendered in ${Date.now() - started} ms`);
  await expect(page.getByTestId("week-total").first()).toHaveText("8:20:00");
  await expect(page.getByTestId("entry-day")).toHaveCount(7);
});
