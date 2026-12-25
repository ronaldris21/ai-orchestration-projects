import type { Page } from "@playwright/test";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import type postgres from "postgres";
import { expect, test, type Workspace } from "./fixtures/account";
import { addEntry, theRow } from "./fixtures/stale";
import { calendarOpened } from "./helpers";

// CLK-422: a time save over an entry that changed somewhere else and that this tab has not read is refused. The other
// client writes to the database, and the tab is not told to read again.
// The server's clock can't be faked, so the zone is picked to make it about noon there: today's entries are in the past.
const offset = 12 - new Date().getUTCHours();
const timeZone = offset >= 0 ? `Etc/GMT-${offset}` : `Etc/GMT+${-offset}`;
test.use({ timezoneId: timeZone });

const REFUSED = "This entry's times changed somewhere else, so nothing was saved.";

/** The local date `daysAgo` days back, and an instant on it. */
const day = (daysAgo: number) => new Date(Date.parse(`${formatInTimeZone(new Date(), timeZone, "yyyy-MM-dd")}T12:00:00Z`) - daysAgo * 86_400_000).toISOString().slice(0, 10);
const at = (clock: string, daysAgo = 2) => fromZonedTime(`${day(daysAgo)}T${clock}:00`, timeZone);
const local = (date: Date) => formatInTimeZone(date, timeZone, "yyyy-MM-dd'T'HH:mm:ss");

async function move(db: postgres.Sql, id: string, start: Date, end: Date | null) {
  const seconds = end && (end.getTime() - start.getTime()) / 1000;
  await db`update time_entries set started_at = ${start}, ended_at = ${end}, duration_seconds = ${seconds} where id = ${id}`;
}

const storedRange = async (db: postgres.Sql, id: string) => {
  const [row] = await db<{ started_at: Date; ended_at: Date | null }[]>`select started_at, ended_at from time_entries where id = ${id}`;
  return [row!.started_at, row!.ended_at];
};

const editor = (page: Page) => page.getByRole("dialog", { name: "Edit time" });
const field = (page: Page, name: "Date" | "Start time" | "End time") => editor(page).getByLabel(name);
const save = (page: Page) => editor(page).getByRole("button", { name: "Save", exact: true }).click();
const toast = (page: Page) => page.getByTestId("entry-toast");

async function openEditor(page: Page, db: postgres.Sql, workspace: Workspace) {
  const id = await addEntry(db, workspace, "Review", at("09:00"), at("10:00"));
  await page.goto("/tracker");
  await theRow(page).getByTitle("Edit start, end and date").click();
  return id;
}

test("time editor: a date moved elsewhere is not overwritten; the typed end stays, and Save again stores it", async ({ page, db, workspace }) => {
  const id = await openEditor(page, db, workspace);
  await field(page, "End time").fill("11:00");
  await move(db, id, at("09:00", 5), at("10:00", 5));
  await save(page);

  await expect(toast(page)).toContainText(REFUSED);
  await expect(field(page, "Date")).toHaveValue(day(5));
  await expect(field(page, "End time")).toHaveValue("11:00");
  expect(await storedRange(db, id)).toEqual([at("09:00", 5), at("10:00", 5)]);

  await save(page);
  await expect(editor(page)).toHaveCount(0);
  await expect.poll(() => storedRange(db, id)).toEqual([at("09:00", 5), at("11:00", 5)]);
});

test("time editor: a start moved elsewhere is shown; after Escape the row has the new times", async ({ page, db, workspace }) => {
  const id = await openEditor(page, db, workspace);
  await field(page, "End time").fill("11:00");
  await move(db, id, at("08:00"), at("10:00"));
  await save(page);

  await expect(toast(page)).toContainText(REFUSED);
  await expect(field(page, "Start time")).toHaveValue("08:00");
  await expect(field(page, "End time")).toHaveValue("11:00");
  await page.keyboard.press("Escape");
  await expect(theRow(page).getByTitle("Edit start, end and date")).toHaveText("8:00 AM – 10:00 AM");
  expect(await storedRange(db, id)).toEqual([at("08:00"), at("10:00")]);
});

test("a typed end is not stored against a date that moved less than a day back", async ({ page, db, workspace }) => {
  const id = await openEditor(page, db, workspace);
  await field(page, "End time").fill("10:30");
  await move(db, id, at("13:00", 3), at("14:00", 3));
  await save(page);

  await expect(toast(page)).toContainText(REFUSED);
  await expect(field(page, "Date")).toHaveValue(day(3));
  await expect(field(page, "End time")).toHaveValue("10:30");
  expect(await storedRange(db, id)).toEqual([at("13:00", 3), at("14:00", 3)]);
});

test("duration editor: refused, it closes, shows the current times and names what was typed", async ({ page, db, workspace }) => {
  const id = await addEntry(db, workspace, "Review", at("09:00"), at("10:00"));
  await page.goto("/tracker");
  await theRow(page).getByTitle("Edit duration").click();
  const input = page.getByRole("textbox", { name: "Edit duration" });
  await input.fill("1:30");
  await move(db, id, at("08:00"), at("10:00"));
  await input.press("Enter");

  await expect(toast(page)).toContainText(REFUSED);
  await expect(toast(page)).toContainText('You typed "1:30".');
  await expect(input).toHaveCount(0);
  await expect(theRow(page).getByTitle("Edit start, end and date")).toHaveText("8:00 AM – 10:00 AM");
  await expect(theRow(page).getByTestId("entry-duration")).toHaveText("2:00:00");
  expect(await storedRange(db, id)).toEqual([at("08:00"), at("10:00")]);
});

test("overlap question: its yes does not write over times changed since it was asked", async ({ page, db, workspace }) => {
  await addEntry(db, workspace, "Workshop", at("12:00"), at("13:00"));
  const id = await addEntry(db, workspace, "Review", at("09:00"), at("10:00"));
  await page.goto("/tracker");
  await theRow(page).filter({ hasText: "Review" }).getByTitle("Edit start, end and date").click();
  await field(page, "End time").fill("12:30");
  await save(page);
  await expect(page.getByTestId("entry-confirm-overlap")).toContainText("Workshop");

  await move(db, id, at("08:00"), at("10:00"));
  await page.getByRole("button", { name: "Save anyway" }).click();
  await expect(toast(page)).toContainText(REFUSED);
  await expect(page.getByTestId("entry-confirm")).toHaveCount(0);
  await expect(field(page, "Start time")).toHaveValue("08:00");
  await expect(field(page, "End time")).toHaveValue("12:30");
  expect(await storedRange(db, id)).toEqual([at("08:00"), at("10:00")]);
});

test("detailed report: the time editor stays open with the typed end over the new times", async ({ page, db, workspace }) => {
  const id = await addEntry(db, workspace, "Review", at("09:00"), at("10:00"));
  await page.goto(`/reports/detailed?from=${day(6)}&to=${day(0)}`);
  await page.waitForLoadState("networkidle"); // the controls only work once the page has hydrated
  await page.getByTestId("detailed-row").getByTitle("Edit start, end and date").click();
  await field(page, "End time").fill("11:00");
  await move(db, id, at("08:00"), at("10:00"));
  await save(page);

  await expect(toast(page)).toContainText(REFUSED);
  await expect(field(page, "Start time")).toHaveValue("08:00");
  await expect(field(page, "End time")).toHaveValue("11:00");
  expect(await storedRange(db, id)).toEqual([at("08:00"), at("10:00")]);
});

async function seedRunning(db: postgres.Sql, workspace: Workspace) {
  // One minute past the hour two hours ago, so the time the form names is known.
  const start = new Date(Math.floor((Date.now() - 2 * 3_600_000) / 60_000) * 60_000);
  return { id: await addEntry(db, workspace, "Deep work", start, null), start };
}

/** Types another start into the open form after one was stored elsewhere: refused with the new one named, then saved. */
async function expectStartRefusedThenSaved(page: Page, db: postgres.Sql, id: string, start: Date, readByTab?: () => Promise<void>) {
  const form = page.getByRole("form", { name: "Edit start time" });
  const input = form.getByLabel("Start time");
  const elsewhere = new Date(start.getTime() - 3_600_000);
  const typed = new Date(start.getTime() - 1_800_000);
  await input.fill(local(typed));
  await move(db, id, elsewhere, null);
  await readByTab?.();
  await form.getByRole("button", { name: "Save" }).click();

  await expect(form.getByRole("alert")).toContainText(`this timer now starts ${formatInTimeZone(elsewhere, timeZone, "MMM d, h:mm a")}`);
  await expect(input).toHaveValue(local(typed).replace(/:00$/, ""));
  expect(await storedRange(db, id)).toEqual([elsewhere, null]);

  await form.getByRole("button", { name: "Save" }).click();
  await expect(form).toHaveCount(0);
  await expect.poll(() => storedRange(db, id)).toEqual([typed, null]);
}

test("running start in the timer bar: refused with the new start named, and Save again stores the typed one", async ({ page, db, workspace }) => {
  const { id, start } = await seedRunning(db, workspace);
  await page.goto("/tracker");
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeEnabled();
  await page.getByTestId("timer-elapsed").click();
  await expectStartRefusedThenSaved(page, db, id, start);
});

test("running start: a new start the tab has read under the open form is not what the form showed", async ({ page, db, workspace }) => {
  const { id, start } = await seedRunning(db, workspace);
  await page.goto("/tracker");
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toBeEnabled();
  await page.getByTestId("timer-elapsed").click();
  await expectStartRefusedThenSaved(page, db, id, start, async () => {
    await page.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(page.getByTestId("timer-elapsed")).toHaveText(/^3:/); // two hours, and the one it moved back
  });
});

test("running start in the calendar: refused with the new start named, and Save again stores the typed one", async ({ page, db, workspace }) => {
  const { id, start } = await seedRunning(db, workspace);
  await page.goto("/calendar");
  await calendarOpened(page);
  await page.locator('[data-testid="calendar-block"][data-running="true"]').click();
  await page.getByRole("dialog", { name: "Edit entry" }).getByTitle("Edit start time").click();
  await expectStartRefusedThenSaved(page, db, id, start);
});
