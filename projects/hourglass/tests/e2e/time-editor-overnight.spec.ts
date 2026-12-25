import type { Page } from "@playwright/test";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import type postgres from "postgres";
import { expect, test, type Workspace } from "./fixtures/account";
import { addEntry, changeElsewhere, theRow } from "./fixtures/stale";

// CLK-432: an end past midnight typed into the time editor is read on the next day, as the Add form reads it, and asked
// about with the Add form's question when the entry did not run past midnight before.
// No clock changes here, so a length counted between two relative days is the same whenever this runs. The clock-change
// case at the end uses New York and fixed dates.
const timeZone = "America/Bogota";
test.use({ timezoneId: timeZone });

/** The local date `daysAgo` days back, and an instant on it: noon-to-noon arithmetic, so no clock change moves it. */
const day = (daysAgo: number) => new Date(Date.parse(`${formatInTimeZone(new Date(), timeZone, "yyyy-MM-dd")}T12:00:00Z`) - daysAgo * 86_400_000).toISOString().slice(0, 10);
const at = (clock: string, daysAgo: number) => fromZonedTime(`${day(daysAgo)}T${clock}:00`, timeZone);

const storedRange = async (db: postgres.Sql, id: string) => {
  const [row] = await db<{ started_at: Date; ended_at: Date }[]>`select started_at, ended_at from time_entries where id = ${id}`;
  return [row!.started_at, row!.ended_at];
};

const editor = (page: Page) => page.getByRole("dialog", { name: "Edit time" });
const field = (page: Page, name: "Date" | "Start time" | "End time") => editor(page).getByLabel(name);
const save = (page: Page) => editor(page).getByRole("button", { name: "Save", exact: true }).click();
const question = (page: Page) => editor(page).getByTestId("overnight-confirm");
const yes = (page: Page) => question(page).getByRole("button", { name: "Yes, it ends the next day" });
const no = (page: Page) => question(page).getByRole("button", { name: "Fix the times" });

async function openEditor(page: Page, db: postgres.Sql, workspace: Workspace, start: Date, end: Date) {
  const id = await addEntry(db, workspace, "Night shift", start, end);
  await page.goto("/tracker");
  await theRow(page).getByTitle("Edit start, end and date").click();
  return id;
}

/** The server actions the page has sent. */
function actions(page: Page) {
  const sent: string[] = [];
  page.on("request", (r) => r.method() === "POST" && r.headers()["next-action"] && sent.push(r.url()));
  return sent;
}

test("the end of an entry past midnight is changed without a question, and only the end is sent; over an unread start it is refused first", async ({ page, db, workspace }) => {
  const id = await openEditor(page, db, workspace, at("23:00", 3), at("01:00", 2));
  await field(page, "End time").fill("01:30");
  await expect(editor(page).locator("sup")).toHaveText("+1");
  const saves: string[] = [];
  page.on("request", (r) => r.method() === "POST" && r.headers()["next-action"] && r.postData()?.includes('"endAt"') && saves.push(r.postData()!));
  // A newer start this tab has not read: nothing is stored until the person has been shown it (CLK-422).
  await db`update time_entries set ${db({ started_at: at("22:00", 3), duration_seconds: 3 * 3600 })} where id = ${id}`;
  await save(page);
  await expect(page.getByTestId("entry-toast")).toContainText("This entry's times changed somewhere else");
  await expect(field(page, "Start time")).toHaveValue("22:00");
  await expect(field(page, "End time")).toHaveValue("01:30");
  await expect(question(page)).toHaveCount(0);
  expect(await storedRange(db, id)).toEqual([at("22:00", 3), at("01:00", 2)]);
  await save(page);
  await expect(editor(page)).toHaveCount(0);
  await expect.poll(() => storedRange(db, id)).toEqual([at("22:00", 3), at("01:30", 2)]);
  // Both saves sent the end alone: an undefined start travels as "$undefined".
  const sent = saves.map((body) => (JSON.parse(body) as [string, { startAt?: string; endAt?: string }])[1]);
  expect(sent.map((p) => [p.startAt ?? "$undefined", p.endAt])).toEqual(Array(2).fill(["$undefined", at("01:30", 2).toISOString()]));
});

test("an end that would make an entry past midnight far longer is asked about; No keeps the text and saves nothing", async ({ page, db, workspace }) => {
  const id = await openEditor(page, db, workspace, at("23:00", 3), at("01:00", 2));
  const sent = actions(page);
  await field(page, "End time").fill("22:00");
  await save(page);
  await expect(question(page)).toContainText("23:00:00 long and ends the next day");
  await no(page).click();
  await expect(question(page)).toHaveCount(0);
  await expect(field(page, "End time")).toHaveValue("22:00");
  expect(sent).toEqual([]);
  expect(await storedRange(db, id)).toEqual([at("23:00", 3), at("01:00", 2)]);
});

test("the same with a changed date: the end stays past midnight, on the new date", async ({ page, db, workspace }) => {
  const id = await openEditor(page, db, workspace, at("23:00", 3), at("01:00", 2));
  await field(page, "Date").fill(day(4));
  await field(page, "End time").fill("01:30");
  await save(page);
  await expect.poll(() => storedRange(db, id)).toEqual([at("23:00", 4), at("01:30", 3)]);
  await expect(question(page)).toHaveCount(0);
});

test("an end that newly runs past midnight asks, naming the length; No and Escape keep what was typed", async ({ page, db, workspace }) => {
  const id = await openEditor(page, db, workspace, at("23:00", 3), at("23:30", 3));
  const sent = actions(page);
  await field(page, "End time").fill("01:30");
  await expect(editor(page).locator("sup")).toHaveText("+1");
  await save(page);
  await expect(question(page)).toContainText("End time is before start time");
  await expect(question(page)).toContainText("2:30:00 long and ends the next day");
  await expect(no(page)).toBeFocused();

  await no(page).click();
  await expect(question(page)).toHaveCount(0);
  await expect(field(page, "End time")).toHaveValue("01:30");
  await expect(field(page, "End time")).toBeFocused();

  await save(page);
  await page.keyboard.press("Escape");
  await expect(question(page)).toHaveCount(0);
  await expect(field(page, "End time")).toHaveValue("01:30");

  // Escape from a field answers the question too, rather than closing the editor over what was typed.
  await save(page);
  await field(page, "Start time").focus();
  await page.keyboard.press("Escape");
  await expect(question(page)).toHaveCount(0);
  await expect(field(page, "End time")).toHaveValue("01:30");
  expect(sent).toEqual([]);
  expect(await storedRange(db, id)).toEqual([at("23:00", 3), at("23:30", 3)]);

  await save(page);
  await yes(page).click();
  await expect(editor(page)).toHaveCount(0);
  await expect.poll(() => storedRange(db, id)).toEqual([at("23:00", 3), at("01:30", 2)]);
});

test("a changed date asks too; a start moved past the end is refused as before, with no question", async ({ page, db, workspace }) => {
  const id = await openEditor(page, db, workspace, at("09:00", 3), at("10:00", 3));
  await field(page, "Start time").fill("11:00");
  await save(page);
  await expect(editor(page).getByRole("alert")).toContainText("End time must be after start time.");
  await expect(question(page)).toHaveCount(0);

  await field(page, "Start time").fill("09:00");
  await field(page, "Date").fill(day(4));
  await field(page, "End time").fill("08:00");
  await save(page);
  await expect(question(page)).toContainText("23:00:00 long");
  await yes(page).click();
  await expect.poll(() => storedRange(db, id)).toEqual([at("09:00", 4), at("08:00", 3)]);
});

test("a newer start read while the question is open drops it, and the next Save asks about the new length", async ({ page, db, workspace }) => {
  const id = await openEditor(page, db, workspace, at("23:00", 3), at("23:30", 3));
  await field(page, "End time").fill("01:30");
  await save(page);
  await expect(question(page)).toContainText("2:30:00 long");

  await changeElsewhere(page, db, id, { started_at: at("22:00", 3), duration_seconds: 1.5 * 3600 });
  await expect(question(page)).toHaveCount(0);
  await save(page);
  await expect(question(page)).toContainText("3:30:00 long");
  await yes(page).click();
  await expect.poll(() => storedRange(db, id)).toEqual([at("22:00", 3), at("01:30", 2)]);
});

test("a yes does not stretch a newer start that was not read into more than a day", async ({ page, db, workspace }) => {
  const id = await openEditor(page, db, workspace, at("23:00", 3), at("23:30", 3));
  await field(page, "End time").fill("01:30");
  await save(page);
  await db`update time_entries set ${db({ started_at: at("00:10", 3), duration_seconds: (23 * 60 + 20) * 60 })} where id = ${id}`;
  await yes(page).click();
  await expect(page.getByTestId("entry-toast")).toContainText("This entry's times changed somewhere else");
  await expect(field(page, "End time")).toHaveValue("01:30");
  expect(await storedRange(db, id)).toEqual([at("00:10", 3), at("23:30", 3)]);
});

test("a yes does not store another length than the one it named, over a start that was not read", async ({ page, db, workspace }) => {
  const id = await openEditor(page, db, workspace, at("23:00", 3), at("23:30", 3));
  await field(page, "End time").fill("01:30");
  await save(page);
  await expect(question(page)).toContainText("2:30:00 long");
  // Under a day with the typed end, 15.5 hours, so only the start the question was about can tell.
  await db`update time_entries set ${db({ started_at: at("10:00", 3), duration_seconds: 13.5 * 3600 })} where id = ${id}`;
  await yes(page).click();
  await expect(page.getByTestId("entry-toast")).toContainText("This entry's times changed somewhere else");
  await expect(field(page, "Start time")).toHaveValue("10:00");
  await expect(field(page, "End time")).toHaveValue("01:30");
  expect(await storedRange(db, id)).toEqual([at("10:00", 3), at("23:30", 3)]);
});

test.describe("in New York", () => {
  test.use({ timezoneId: "America/New_York" });

  test("on the night the clocks go back the question names the time that really passes", async ({ page, db, workspace }) => {
    // New York, 31 October 2026, 23:00 (EDT). The calendar reaches it: the tracker list starts two weeks back.
    const id = await addEntry(db, workspace, "Night shift", new Date("2026-11-01T03:00:00Z"), new Date("2026-11-01T03:30:00Z"));
    const openFromCalendar = async () => {
      await page.goto("/calendar?view=day&date=2026-10-31");
      await page.getByTestId("calendar-block").click();
      await page.getByRole("dialog", { name: "Edit entry" }).getByTitle("Edit start, end and date").click();
    };
    await openFromCalendar();
    await field(page, "End time").fill("03:00");
    await save(page);
    await expect(question(page)).toContainText("5:00:00 long");
    await yes(page).click();
    await expect.poll(() => storedRange(db, id)).toEqual([new Date("2026-11-01T03:00:00Z"), new Date("2026-11-01T08:00:00Z")]);

    // Now past midnight: 01:30 happens twice and is read as the first, as the Add form reads it, without a question.
    await openFromCalendar();
    await field(page, "End time").fill("01:30");
    await save(page);
    await expect.poll(() => storedRange(db, id)).toEqual([new Date("2026-11-01T03:00:00Z"), new Date("2026-11-01T05:30:00Z")]);
  });
});
