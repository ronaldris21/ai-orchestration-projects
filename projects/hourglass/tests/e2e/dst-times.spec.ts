// CLK-321: on a day the clocks change, the start and end the user types are the ones saved, and the length is the time
// that really passed. New York changes on 8 March and 1 November 2026.
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/account";

test.use({ timezoneId: "America/New_York" });

const bar = (page: Page) => page.getByTestId("timer-bar");
const field = (page: Page, name: string) => bar(page).getByLabel(name, { exact: true });
const add = (page: Page) => bar(page).getByRole("button", { name: "Add", exact: true });
const added = (page: Page) => page.getByTestId("timer-toast");

/** The entry as the calendar shows it again: the tracker list starts two weeks back. */
async function reopen(page: Page, date: string) {
  await page.goto(`/calendar?view=day&date=${date}`);
  await page.getByTestId("calendar-block").click();
  return page.getByRole("dialog", { name: "Edit entry" });
}

async function typeEntry(page: Page, date: string, start: string, end: string) {
  await page.goto("/tracker");
  await bar(page).getByRole("button", { name: "Manual mode" }).click();
  // Emptied first: the form opens with the time it is now, and typing a value a field already has is no edit.
  for (const [name, value] of [["Date", date], ["Start time", start], ["End time", end]] as const) {
    await field(page, name).fill("");
    await field(page, name).fill(value);
  }
}

for (const [season, date, start, end, range, duration] of [
  ["spring", "2026-03-08", "01:00", "04:00", "1:00 AM – 4:00 AM", "2:00:00"],
  ["autumn", "2026-11-01", "00:30", "03:00", "12:30 AM – 3:00 AM", "3:30:00"],
] as const) {
  test(`manual entry over the ${season} change keeps the typed times`, async ({ page }) => {
    await typeEntry(page, date, start, end);
    await expect(field(page, "Duration")).toHaveValue(duration);
    await add(page).click();
    await expect(added(page)).toContainText(`Added ${duration}`);
    const dialog = await reopen(page, date);
    await expect(dialog.getByTitle("Edit start, end and date")).toContainText(range);
    await expect(dialog).toContainText(duration);
  });
}

test("a time the spring change skips is explained, stays typed and is not saved", async ({ page, db, workspace }) => {
  await typeEntry(page, "2026-03-08", "02:30", "04:00");
  await expect(bar(page).getByRole("alert")).toHaveText("2:30 AM does not exist on this day: clocks jump from 2:00 to 3:00");
  await expect(field(page, "Start time")).toHaveAttribute("aria-invalid", "true");
  await add(page).click();
  await expect(field(page, "Start time")).toHaveValue("02:30");
  await expect(added(page)).toHaveCount(0);
  expect(await db`select 1 from time_entries where workspace_id = ${workspace.id}`).toHaveLength(0);
});

test("in the repeated autumn hour the bar says which occurrence it uses, and saving the row again changes nothing", async ({ page }) => {
  await typeEntry(page, "2026-11-01", "01:30", "01:10");
  await expect(field(page, "Duration")).toHaveValue("0:40:00");
  await expect(bar(page).getByTestId("clock-notes")).toContainText("1:30 AM happens twice on this day: using the first, before the clocks go back");
  await expect(bar(page).getByTestId("clock-notes")).toContainText("1:10 AM happens twice on this day: using the second, after the clocks go back");
  await add(page).click();
  await expect(added(page)).toContainText("Added 0:40:00");
  await expect(bar(page).getByTestId("overnight-confirm")).toHaveCount(0);

  const dialog = await reopen(page, "2026-11-01");
  await dialog.getByTitle("Edit start, end and date").click();
  const editor = page.getByRole("dialog", { name: "Edit time" });
  await expect(editor.getByTestId("clock-notes")).toContainText("using the second, after the clocks go back");
  await editor.getByRole("button", { name: "Save" }).click();
  await expect(editor).toHaveCount(0);
  await expect(dialog).toContainText("0:40:00");
});

for (const [season, date, start, end, instants] of [
  ["spring", "2026-03-08", "01:00", "04:00", ["2026-03-08T06:00:00.000Z", "2026-03-08T08:00:00.000Z"]],
  ["autumn", "2026-11-01", "00:30", "03:00", ["2026-11-01T04:30:00.000Z", "2026-11-01T08:00:00.000Z"]],
] as const) {
  test(`the calendar's edit dialog keeps the times typed on the ${season} change day`, async ({ page, db, workspace }) => {
    await db`insert into time_entries (workspace_id, user_id, description, started_at, ended_at, duration_seconds)
      values (${workspace.id}, ${workspace.userId}, 'Move me', '2026-02-02T14:00:00Z', '2026-02-02T15:00:00Z', 3600)`;
    await page.goto("/calendar?view=day&date=2026-02-02");
    await page.getByTestId("calendar-block").click();
    await page.getByRole("dialog", { name: "Edit entry" }).getByTitle("Edit start, end and date").click();
    const editor = page.getByRole("dialog", { name: "Edit time" });
    await editor.getByLabel("Date").fill(date);
    await editor.getByLabel("Start time").fill(start);
    await editor.getByLabel(/^End time/).fill(end);
    await editor.getByRole("button", { name: "Save" }).click();
    await expect(editor).toHaveCount(0);
    await expect
      .poll(async () => {
        const [saved] = await db<{ started_at: Date; ended_at: Date }[]>`select started_at, ended_at from time_entries where workspace_id = ${workspace.id}`;
        return [saved!.started_at.toISOString(), saved!.ended_at.toISOString()];
      })
      .toEqual(instants);
  });
}
