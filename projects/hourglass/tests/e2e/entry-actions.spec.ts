import type { Locator, Page } from "@playwright/test";
import { formatInTimeZone } from "date-fns-tz";
import type postgres from "postgres";
import { addDays, localDate, startOfLocalDay, startOfWeekDate } from "../../src/lib/time";
import { expect, test, type Workspace } from "./fixtures/account";

// CLK-9: edit, continue, duplicate, delete with undo and the billable toggle on the entry rows. The user lives in New
// York, so every time typed in an editor must come out as New York local time in the database.
const timeZone = "America/New_York";
test.use({ timezoneId: timeZone });

const today = () => localDate(new Date(), timeZone);
const at = (hour: number, minute = 0) => new Date(startOfLocalDay(today(), timeZone).getTime() + (hour * 60 + minute) * 60_000);

type Row = { id: string; description: string; started_at: Date; ended_at: Date | null; duration_seconds: number | null; billable: boolean };

async function seed(db: postgres.Sql, workspace: Workspace, entries: { description: string; start: Date; seconds: number; billable?: boolean }[]) {
  const rows = entries.map((e) => ({
    workspace_id: workspace.id,
    user_id: workspace.userId,
    description: e.description,
    billable: e.billable ?? false,
    started_at: e.start,
    ended_at: new Date(e.start.getTime() + e.seconds * 1000),
    duration_seconds: e.seconds,
  }));
  await db`insert into time_entries ${db(rows)}`;
}

const entriesOf = (db: postgres.Sql, workspace: Workspace) =>
  db<Row[]>`select id, description, started_at, ended_at, duration_seconds, billable from time_entries where workspace_id = ${workspace.id} order by started_at, created_at`;

const onDay = (date: string, hour: number) => new Date(startOfLocalDay(date, timeZone).getTime() + hour * 3_600_000);
const row = (page: Page, text: string): Locator => page.getByTestId("entry-row").filter({ hasText: text });
const dayTotal = (page: Page) => page.getByTestId("day-total").first();
const weekTotal = (page: Page) => page.getByTestId("week-total").first();

test("clicking the description edits it in place: Enter saves, Esc cancels, and it survives a reload", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Invoice prep", start: at(9), seconds: 3600 }]);
  await page.goto("/tracker");

  await row(page, "Invoice prep").getByTitle("Edit description").click();
  await page.getByLabel("Edit description").fill("Throwaway");
  await page.keyboard.press("Escape");
  await expect(row(page, "Invoice prep")).toBeVisible();
  expect((await entriesOf(db, workspace))[0]?.description).toBe("Invoice prep");

  await row(page, "Invoice prep").getByTitle("Edit description").click();
  await page.getByLabel("Edit description").fill("Invoice prep for Rowan");
  await page.keyboard.press("Enter");
  await expect(row(page, "Invoice prep for Rowan")).toBeVisible();
  await expect.poll(async () => (await entriesOf(db, workspace))[0]?.description).toBe("Invoice prep for Rowan");

  await row(page, "Invoice prep for Rowan").getByTitle("Edit description").click();
  await page.getByLabel("Edit description").fill("Saved by leaving the field");
  await page.getByRole("heading", { name: "Time tracker" }).click();
  await expect.poll(async () => (await entriesOf(db, workspace))[0]?.description).toBe("Saved by leaving the field");

  await page.reload();
  await expect(row(page, "Saved by leaving the field")).toBeVisible();
});

test("a typed duration keeps the start and moves the end, and the totals follow", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Design review", start: at(9), seconds: 3600 }]);
  await page.goto("/tracker");
  await expect(dayTotal(page)).toHaveText("1:00:00");

  const r = row(page, "Design review");
  await r.getByTitle("Edit duration").click();
  await page.getByLabel("Edit duration").fill("1h15m");
  await page.keyboard.press("Enter");
  await expect(r.getByTestId("entry-duration")).toHaveText("1:15:00");
  await expect(r).toContainText("9:00 AM – 10:15 AM");
  await expect(dayTotal(page)).toHaveText("1:15:00");
  await expect(weekTotal(page)).toHaveText("1:15:00");
  await expect.poll(async () => (await entriesOf(db, workspace))[0]?.ended_at?.toISOString()).toBe(at(10, 15).toISOString());
  expect((await entriesOf(db, workspace))[0]?.started_at.toISOString()).toBe(at(9).toISOString());

  await r.getByTitle("Edit duration").click();
  await page.getByLabel("Edit duration").fill("soon");
  await page.keyboard.press("Enter");
  await expect(r.getByRole("alert")).toHaveText("Use a format like 1:30, 1h 30m, 90m or 1.5.");
  await expect(page.getByLabel("Edit duration")).toHaveValue("soon");
  expect((await entriesOf(db, workspace))[0]?.duration_seconds).toBe(4500);
  await page.keyboard.press("Escape");
  await expect(r.getByRole("alert")).toHaveCount(0);
  await expect(dayTotal(page)).toHaveText("1:15:00");
});

test("the time editor saves local times, asks about an end before the start, and a date change keeps the clocks", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Standup", start: at(9), seconds: 1800 }]);
  await page.goto("/tracker");
  const r = row(page, "Standup");
  const editor = page.getByLabel("Edit time");

  await r.getByTitle("Edit start, end and date").click();
  await editor.getByLabel("End time").fill("8:00");
  await editor.getByRole("button", { name: "Save" }).click();
  await expect(editor.getByTestId("overnight-confirm")).toContainText("ends the next day");
  await editor.getByRole("button", { name: "Fix the times" }).click();
  expect((await entriesOf(db, workspace))[0]?.duration_seconds).toBe(1800);

  await editor.getByLabel("Start time").fill("13:30");
  await editor.getByLabel("End time").fill("15:00");
  await editor.getByLabel("End time").press("Enter");
  await expect(editor).toHaveCount(0);
  await expect(r).toContainText("1:30 PM – 3:00 PM");
  await expect(r.getByTestId("entry-duration")).toHaveText("1:30:00");
  await expect(dayTotal(page)).toHaveText("1:30:00");
  await expect.poll(async () => (await entriesOf(db, workspace))[0]?.started_at.toISOString()).toBe(at(13, 30).toISOString());
  expect((await entriesOf(db, workspace))[0]?.ended_at?.toISOString()).toBe(at(15).toISOString());

  const lastWeek = new Date(startOfLocalDay(today(), timeZone).getTime() - 3 * 86_400_000);
  await r.getByTitle("Edit start, end and date").click();
  await editor.getByLabel("Date").fill(localDate(lastWeek, timeZone));
  await editor.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("entry-day").first().getByRole("heading", { level: 3 })).not.toHaveText("Today");
  const day = startOfLocalDay(localDate(lastWeek, timeZone), timeZone).getTime();
  await expect.poll(async () => (await entriesOf(db, workspace))[0]?.started_at.toISOString()).toBe(new Date(day + (13 * 60 + 30) * 60_000).toISOString());
  expect((await entriesOf(db, workspace))[0]?.duration_seconds).toBe(5400);
});

test("fixing the end of a 23 hour overnight entry saves 8 hours, never a 32 hour entry", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Mistyped entry", start: at(9), seconds: 23 * 3600 }]);
  await page.goto("/tracker");
  const r = row(page, "Mistyped entry");
  const editor = page.getByLabel("Edit time");

  await r.getByTitle("Edit start, end and date").click();
  await expect(editor.getByText("+1")).toBeVisible();
  await editor.getByLabel("End time").fill("17:00");
  await expect(editor.getByText("+1")).toHaveCount(0);
  await editor.getByLabel("End time").press("Enter");
  await expect(editor).toHaveCount(0);
  await expect(r.getByTestId("entry-duration")).toHaveText("8:00:00");
  await expect.poll(async () => (await entriesOf(db, workspace))[0]?.duration_seconds).toBe(8 * 3600);
  expect((await entriesOf(db, workspace))[0]?.ended_at?.toISOString()).toBe(at(17).toISOString());
});

test("a 25 hour forgotten timer keeps its length on an unchanged Save and on a date-only change", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Forgotten timer", start: at(9), seconds: 25 * 3600 }]);
  await page.goto("/tracker");
  const r = row(page, "Forgotten timer");
  const editor = page.getByLabel("Edit time");

  await r.getByTitle("Edit start, end and date").click();
  await expect(editor.getByText("+1")).toBeVisible();
  await editor.getByRole("button", { name: "Save" }).click();
  await expect(editor).toHaveCount(0);
  await expect(r.getByTestId("entry-duration")).toHaveText("25:00:00");
  expect((await entriesOf(db, workspace))[0]?.duration_seconds).toBe(25 * 3600);

  const earlier = addDays(today(), -3);
  await r.getByTitle("Edit start, end and date").click();
  await editor.getByLabel("Date").fill(earlier);
  await editor.getByRole("button", { name: "Save" }).click();
  await expect.poll(async () => (await entriesOf(db, workspace))[0]?.started_at.toISOString()).toBe(onDay(earlier, 9).toISOString());
  expect((await entriesOf(db, workspace))[0]?.duration_seconds).toBe(25 * 3600);
});

test("the $ toggle flips billable and survives a reload", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Hosting", start: at(9), seconds: 600 }]);
  await page.goto("/tracker");
  const toggle = row(page, "Hosting").getByRole("button", { name: "Billable" });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await entriesOf(db, workspace))[0]?.billable).toBe(true);
  await page.reload();
  await expect(row(page, "Hosting").getByRole("button", { name: "Billable" })).toHaveAttribute("aria-pressed", "true");
  await row(page, "Hosting").getByRole("button", { name: "Billable" }).click();
  await expect.poll(async () => (await entriesOf(db, workspace))[0]?.billable).toBe(false);
});

test("Continue starts a timer with the same description and billable flag and stops the running one", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Contract review", start: at(8), seconds: 3600, billable: true }]);
  await db`insert into time_entries (workspace_id, user_id, description, started_at) values (${workspace.id}, ${workspace.userId}, 'Other work', date_trunc('second', now() - interval '90 seconds'))`;
  await page.goto("/tracker");
  const bar = page.getByTestId("timer-bar");
  await expect(bar.getByPlaceholder("What are you working on?")).toHaveValue("Other work");

  await row(page, "Contract review").getByRole("button", { name: "Continue" }).click();
  await expect(bar.getByPlaceholder("What are you working on?")).toHaveValue("Contract review");
  await expect(bar.getByRole("button", { name: "Billable" })).toHaveAttribute("aria-pressed", "true");
  await expect(row(page, "Other work")).toBeVisible();
  const rows = await entriesOf(db, workspace);
  expect(rows.filter((e) => e.ended_at === null).map((e) => e.description)).toEqual(["Contract review"]);
  expect(rows.find((e) => e.description === "Other work")?.ended_at).not.toBeNull();
});

test("Duplicate adds a copy that starts where the original ends and the totals double", async ({ page, db, workspace }) => {
  // Yesterday, so the copy (10:00-11:00) is never in the future, whatever time the run starts.
  const yesterdayAt = (hour: number) => new Date(startOfLocalDay(addDays(today(), -1), timeZone).getTime() + hour * 3_600_000);
  await seed(db, workspace, [
    { description: "Workshop", start: yesterdayAt(9), seconds: 3600, billable: true },
    { description: "Later thing", start: yesterdayAt(7), seconds: 600 },
  ]);
  await page.goto("/tracker");
  await expect(dayTotal(page)).toHaveText("1:10:00");

  await row(page, "Workshop").getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();
  await expect(page.getByTestId("entry-row")).toHaveCount(3);
  await expect(dayTotal(page)).toHaveText("2:10:00");
  await expect(page.getByTestId("entry-row").nth(0)).toContainText("Workshop");
  await expect(page.getByTestId("entry-row").nth(1)).toContainText("Workshop");
  await expect(page.getByTestId("entry-row").nth(2)).toContainText("Later thing");
  await expect(page.getByTestId("entry-row").nth(1).getByRole("button", { name: "Billable" })).toHaveAttribute("aria-pressed", "true");
  const copies = (await entriesOf(db, workspace)).filter((e) => e.description === "Workshop");
  expect(copies).toHaveLength(2);
  expect(copies[1]?.started_at.toISOString()).toBe(copies[0]?.ended_at?.toISOString());

  await page.reload();
  await expect(page.getByTestId("entry-row").nth(1)).toContainText("Workshop");
  await expect(page.getByTestId("entry-row").nth(2)).toContainText("Later thing");
});

test("Delete removes the row at once, Undo brings it back with the totals, and an unundone delete stays gone", async ({ page, db, workspace }) => {
  await seed(db, workspace, [
    { description: "Keep me", start: at(9), seconds: 3600 },
    { description: "Mistyped entry", start: at(11), seconds: 1800 },
  ]);
  await page.goto("/tracker");
  await expect(dayTotal(page)).toHaveText("1:30:00");

  await row(page, "Mistyped entry").getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(row(page, "Mistyped entry")).toHaveCount(0);
  await expect(dayTotal(page)).toHaveText("1:00:00");
  await expect(weekTotal(page)).toHaveText("1:00:00");
  const toast = page.getByTestId("entry-toast");
  await expect(toast).toContainText("Entry deleted.");

  await toast.getByRole("button", { name: "Undo" }).click();
  await expect(row(page, "Mistyped entry")).toBeVisible();
  await expect(dayTotal(page)).toHaveText("1:30:00");
  await expect(weekTotal(page)).toHaveText("1:30:00");
  expect(await entriesOf(db, workspace)).toHaveLength(2);

  await row(page, "Mistyped entry").getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await expect(toast).toBeVisible();
  await expect.poll(async () => (await entriesOf(db, workspace)).map((e) => e.description)).toEqual(["Keep me"]);
  await page.reload();
  await expect(row(page, "Mistyped entry")).toHaveCount(0);
  await expect(dayTotal(page)).toHaveText("1:00:00");
  expect((await entriesOf(db, workspace)).map((e) => e.description)).toEqual(["Keep me"]);
});

async function moveDate(page: Page, r: Locator, date: string) {
  await r.getByTitle("Edit start, end and date").click();
  await page.getByLabel("Edit time").getByLabel("Date").fill(date);
  await page.getByLabel("Edit time").getByRole("button", { name: "Save" }).click();
}

test("after Load more, moving an older entry to today shows it once and counts it once", async ({ page, db, workspace }) => {
  const thisWeek = startOfWeekDate(today(), 1);
  await seed(db, workspace, [
    { description: "Current work", start: at(9), seconds: 1800 },
    { description: "Old invoice", start: onDay(addDays(thisWeek, -8), 13), seconds: 3600 },
  ]);
  await page.goto("/tracker");
  await page.getByRole("button", { name: "Load more" }).click();
  await expect(row(page, "Old invoice")).toHaveCount(1);
  await expect(page.getByTestId("week-total")).toHaveText(["0:30:00", "1:00:00"]);

  await moveDate(page, row(page, "Old invoice"), today());
  await expect(row(page, "Old invoice")).toHaveCount(1);
  await expect(page.getByTestId("entry-row")).toHaveCount(2);
  await expect(dayTotal(page)).toHaveText("1:30:00");
  await expect.poll(async () => (await entriesOf(db, workspace)).filter((e) => e.started_at.getTime() === at(13).getTime()).length).toBe(1);
  await page.waitForLoadState("networkidle");
  await expect(row(page, "Old invoice")).toHaveCount(1);
  await expect(page.getByTestId("entry-row")).toHaveCount(2);
  await expect(dayTotal(page)).toHaveText("1:30:00");
  await expect(weekTotal(page)).toHaveText("1:30:00");
});

test("after Load more, moving a current entry into a loaded older week keeps it visible and counted there", async ({ page, db, workspace }) => {
  const thisWeek = startOfWeekDate(today(), 1);
  const olderDay = addDays(thisWeek, -8);
  await seed(db, workspace, [
    { description: "Current work", start: at(9), seconds: 1800 },
    { description: "Old invoice", start: onDay(olderDay, 13), seconds: 3600 },
  ]);
  await page.goto("/tracker");
  await page.getByRole("button", { name: "Load more" }).click();
  await expect(row(page, "Old invoice")).toHaveCount(1);

  await moveDate(page, row(page, "Current work"), olderDay);
  await expect.poll(async () => (await entriesOf(db, workspace)).every((e) => e.started_at.getTime() < Date.now() - 6 * 86_400_000)).toBe(true);
  await expect(row(page, "Current work")).toHaveCount(1);
  await expect(page.getByTestId("entry-week")).toHaveCount(1);
  await expect(page.getByTestId("week-total")).toHaveText("1:30:00");
  await expect(page.getByTestId("entry-row")).toHaveCount(2);
});

test("a save the server refuses puts the old value back and says so", async ({ page, db, workspace }) => {
  await seed(db, workspace, [{ description: "Soon gone", start: at(9), seconds: 3600 }]);
  await page.goto("/tracker");
  await db`delete from time_entries where workspace_id = ${workspace.id}`;

  const r = row(page, "Soon gone");
  await r.getByTitle("Edit duration").click();
  await page.getByLabel("Edit duration").fill("2h");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("entry-toast")).toContainText("Time entry not found.");
  await expect(r.getByTestId("entry-duration")).toHaveText("1:00:00");
  await expect(dayTotal(page)).toHaveText("1:00:00");
});

const confirm = (page: Page) => page.getByTestId("entry-confirm");

test("the complaint's case: 7:00-8:30 edited to 3:00-4:00 over two entries names them and changes nothing until Save anyway", async ({ page, db, workspace }) => {
  await seed(db, workspace, [
    { description: "Standup", start: at(3), seconds: 1800 },
    { description: "Review", start: at(3, 45), seconds: 2700 },
    { description: "Deep work", start: at(7), seconds: 5400 },
  ]);
  await page.goto("/tracker");
  await expect(dayTotal(page)).toHaveText("2:45:00");

  const r = row(page, "Deep work");
  const editor = page.getByLabel("Edit time");
  await r.getByTitle("Edit start, end and date").click();
  await editor.getByLabel("Start time").fill("3:00");
  await editor.getByLabel("End time").fill("4:00");
  await editor.getByLabel("End time").press("Enter");

  await expect(confirm(page)).toContainText("Overlaps 2 entries");
  await expect(confirm(page).getByTestId("entry-confirm-overlap")).toHaveText(["Standup3:00 AM – 3:30 AM", "Review3:45 AM – 4:30 AM"]);
  await expect(confirm(page).getByRole("button", { name: "Back to the times" })).toBeFocused();
  await expect(r).toContainText("7:00 AM – 8:30 AM");
  await expect(dayTotal(page)).toHaveText("2:45:00");
  expect((await entriesOf(db, workspace)).find((e) => e.description === "Deep work")?.started_at.toISOString()).toBe(at(7).toISOString());

  await page.keyboard.press("Enter");
  await expect(confirm(page)).toHaveCount(0);
  await expect(editor.getByLabel("End time")).toBeFocused();
  await expect(editor.getByLabel("End time")).toHaveValue("4:00");
  await editor.getByLabel("End time").press("Enter");
  await confirm(page).getByRole("button", { name: "Save anyway" }).click();
  await expect(editor).toHaveCount(0);
  await expect(r).toContainText("3:00 AM – 4:00 AM");
  await expect(dayTotal(page)).toHaveText("2:15:00");
  await expect.poll(async () => (await entriesOf(db, workspace)).find((e) => e.description === "Deep work")?.started_at.toISOString()).toBe(at(3).toISOString());
});

test("an edit into free time, and an edit of only the description, never ask", async ({ page, db, workspace }) => {
  await seed(db, workspace, [
    { description: "Standup", start: at(9), seconds: 3600 },
    { description: "Overlapping already", start: at(9, 30), seconds: 3600 },
  ]);
  await page.goto("/tracker");
  const r = row(page, "Overlapping already");
  await r.getByTitle("Edit description").click();
  await page.getByLabel("Edit description").fill("Renamed");
  await page.keyboard.press("Enter");
  await expect(row(page, "Renamed")).toBeVisible();
  await expect(confirm(page)).toHaveCount(0);

  await row(page, "Renamed").getByTitle("Edit start, end and date").click();
  const editor = page.getByLabel("Edit time");
  await editor.getByLabel("Start time").fill("14:00");
  await editor.getByLabel("End time").fill("15:00");
  await editor.getByLabel("End time").press("Enter");
  await expect(editor).toHaveCount(0);
  await expect(row(page, "Renamed")).toContainText("2:00 PM – 3:00 PM");
});

test("a typed duration that runs into the next entry asks, and Cancel leaves the length alone", async ({ page, db, workspace }) => {
  await seed(db, workspace, [
    { description: "First", start: at(9), seconds: 3600 },
    { description: "Second", start: at(10, 30), seconds: 3600 },
  ]);
  await page.goto("/tracker");
  const r = row(page, "First");
  await r.getByTitle("Edit duration").click();
  await page.getByLabel("Edit duration").fill("2h");
  await page.keyboard.press("Enter");
  await expect(r.getByTestId("entry-confirm")).toContainText("Overlaps 1 entry");
  await expect(r.getByTestId("entry-confirm-overlap")).toHaveText(["Second10:30 AM – 11:30 AM"]);
  await expect(r.getByTestId("entry-duration")).toHaveText("1:00:00");
  await r.getByRole("button", { name: "Cancel" }).click();
  await expect(confirm(page)).toHaveCount(0);
  await expect(r.getByTestId("entry-duration")).toHaveText("1:00:00");

  await r.getByTitle("Edit duration").click();
  await page.getByLabel("Edit duration").fill("2h");
  await page.keyboard.press("Enter");
  await r.getByRole("button", { name: "Save anyway" }).click();
  await expect(r.getByTestId("entry-duration")).toHaveText("2:00:00");
  await expect(confirm(page)).toHaveCount(0);
});

test("Duplicate into a taken slot asks first, and Duplicate anyway adds the copy", async ({ page, db, workspace }) => {
  await seed(db, workspace, [
    { description: "Workshop", start: at(9), seconds: 3600 },
    { description: "Client call", start: at(10, 15), seconds: 1800 },
  ]);
  await page.goto("/tracker");
  await row(page, "Workshop").getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();

  await expect(confirm(page)).toContainText("Overlaps 1 entry");
  await expect(confirm(page).getByTestId("entry-confirm-overlap")).toHaveText(["Client call10:15 AM – 10:45 AM"]);
  await expect(page.getByTestId("entry-row")).toHaveCount(2);
  expect(await entriesOf(db, workspace)).toHaveLength(2);

  await confirm(page).getByRole("button", { name: "Duplicate anyway" }).click();
  await expect(page.getByTestId("entry-row")).toHaveCount(3);
  await expect(confirm(page)).toHaveCount(0);
  expect(await entriesOf(db, workspace)).toHaveLength(3);
});

test("Duplicate into time a running timer covers names it as running from its start to now (CLK-296)", async ({ page, db, workspace }) => {
  // Relative to now: the copy slot, right after the original, has to be in the past and under the timer.
  const ago = (minutes: number) => new Date(Math.floor(Date.now() / 60_000 - minutes) * 60_000);
  const started = ago(90);
  await seed(db, workspace, [{ description: "Workshop", start: ago(180), seconds: 3600 }]);
  await db`insert into time_entries (workspace_id, user_id, description, billable, started_at) values (${workspace.id}, ${workspace.userId}, 'Long run', false, ${started})`;
  await page.goto("/tracker");
  await row(page, "Workshop").getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Duplicate" }).click();

  // A date comes first when the timer started the day before.
  const clock = formatInTimeZone(started, timeZone, "h:mm a");
  await expect(confirm(page).getByTestId("entry-confirm-overlap")).toHaveText([new RegExp(`^Long run(.+, )?${clock} – now$`)]);
});
