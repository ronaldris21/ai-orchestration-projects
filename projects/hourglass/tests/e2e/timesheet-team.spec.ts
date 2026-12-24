import { formatInTimeZone } from "date-fns-tz";
import type { Page } from "@playwright/test";
import type postgres from "postgres";
import { addDays, localDate, startOfLocalDay, startOfWeekDate } from "../../src/lib/time";
import { expect, SIGNED_OUT, test, type Workspace } from "./fixtures/account";
import { signUp } from "./helpers";

// CLK-29: an owner or admin edits a teammate's week. Last week, so nothing typed is later than now.
const timeZone = "America/New_York";
test.use({ timezoneId: timeZone });

const monday = () => addDays(startOfWeekDate(localDate(new Date(), timeZone), 1), -7);
const week = () => `/timesheet?week=${monday()}`;
const heading = () => formatInTimeZone(new Date(`${monday()}T12:00:00Z`), "UTC", "EEE, MMM d");
const mondayCell = (page: Page) => page.getByRole("textbox", { name: `Website redesign, ${heading()}` });
const notFound = (page: Page) => page.getByRole("heading", { name: "Page not found" });

async function project(db: postgres.Sql, workspace: Workspace): Promise<string> {
  const [p] = await db<{ id: string }[]>`insert into projects (workspace_id, name, color) values (${workspace.id}, 'Website redesign', '#2563eb') returning id`;
  return p!.id;
}

const stored = (db: postgres.Sql, workspace: Workspace) =>
  db<{ user_id: string; created_by: string; duration_seconds: number }[]>`select user_id, created_by, duration_seconds from time_entries where workspace_id = ${workspace.id}`;

test("the owner picks a member and adds an hour on Monday, and the member sees it", async ({ page, browser, db, workspace }) => {
  await project(db, workspace);
  const samContext = await browser.newContext(SIGNED_OUT);
  const sam = await samContext.newPage();
  const { email } = await signUp(sam, { name: "Sam Member" });
  const [{ id: samId } = { id: "" }] = await db<{ id: string }[]>`select id from "user" where email = ${email}`;
  await db`insert into workspace_members (workspace_id, user_id, role) values (${workspace.id}, ${samId}, 'member')`;
  await db`update session set active_workspace_id = ${workspace.id} where user_id = ${samId}`;

  await page.goto(week());
  await expect(page.getByTestId("timesheet-teammate")).toHaveCount(0);
  const picker = page.getByLabel("Teammate");
  await expect(picker.getByRole("option")).toHaveText(["Me", "Sam Member"]);
  await picker.selectOption({ label: "Sam Member" });
  await expect(page).toHaveURL(new RegExp(`/timesheet\\?week=${monday()}&member=${samId}$`));
  await expect(page.getByTestId("timesheet-teammate")).toHaveText("You are editing Sam Member’s timesheet.");

  await page.getByRole("button", { name: "Add row" }).click();
  await page.getByRole("option", { name: "Website redesign" }).click();
  await mondayCell(page).fill("1");
  await mondayCell(page).press("Tab");
  await expect(page.getByTestId("timesheet-total")).toHaveText("1:00:00");
  expect(await stored(db, workspace)).toEqual([{ user_id: samId, created_by: workspace.userId, duration_seconds: 3600 }]);

  // The teammate is part of the URL: a reload and the next week keep them, and "Me" has none of the hour.
  await page.reload();
  await expect(mondayCell(page)).toHaveValue("1:00:00");
  await page.getByRole("link", { name: "Previous week" }).click();
  await expect(page).toHaveURL(new RegExp(`week=${addDays(monday(), -7)}&member=${samId}$`));
  await expect(page.getByTestId("timesheet-teammate")).toBeVisible();
  await page.getByRole("link", { name: "Next week" }).click();
  await expect(mondayCell(page)).toHaveValue("1:00:00");
  await picker.selectOption({ label: "Me" });
  await expect(page.getByTestId("timesheet-empty")).toBeVisible();
  await expect(page.getByTestId("timesheet-teammate")).toHaveCount(0);

  await sam.goto(week());
  await expect(mondayCell(sam)).toHaveValue("1:00:00");
  await expect(sam.getByLabel("Teammate")).toHaveCount(0);
  await sam.goto(`${week()}&member=${workspace.userId}`);
  await expect(notFound(sam)).toBeVisible();
  await expect(sam.getByRole("table")).toHaveCount(0);
  await samContext.close();
});

test("losing the role with a teammate's week open refuses the next save", async ({ page, db, workspace, addMember }) => {
  const sam = await addMember("Sam Member");
  const projectId = await project(db, workspace);
  const start = new Date(startOfLocalDay(monday(), timeZone).getTime() + 9 * 3_600_000);
  await db`insert into time_entries (workspace_id, user_id, project_id, started_at, ended_at, duration_seconds)
    values (${workspace.id}, ${sam.userId}, ${projectId}, ${start}, ${new Date(start.getTime() + 3_600_000)}, 3600)`;
  await page.goto(`${week()}&member=${sam.userId}`);
  await expect(mondayCell(page)).toHaveValue("1:00:00");

  await db`update workspace_members set role = 'member' where workspace_id = ${workspace.id} and user_id = ${workspace.userId}`;
  await mondayCell(page).fill("3");
  await mondayCell(page).press("Tab");
  await expect(notFound(page)).toBeVisible();
  expect((await stored(db, workspace)).map((e) => e.duration_seconds)).toEqual([3600]);
});

// On a phone the selector and the title share a row: nothing may push the page sideways.
test("at 375px the teammate selector fits beside the title", async ({ page, addMember }) => {
  await page.setViewportSize({ width: 375, height: 740 });
  const sam = await addMember("Samantha Longname-Fitzgerald");
  await page.goto(`${week()}&member=${sam.userId}`);
  await expect(page.getByLabel("Teammate")).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
});
