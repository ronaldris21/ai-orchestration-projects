import type { Page } from "@playwright/test";
import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import type postgres from "postgres";
import { expect, test, type Workspace } from "./fixtures/account";
import { addEntry, changeElsewhere, theRow } from "./fixtures/stale";

// CLK-418: the time editor against an entry that changed while it was open. A field shows the newest saved value until
// it is typed in, and Save writes only what was typed.
const timeZone = "America/New_York";
test.use({ timezoneId: timeZone });

/** The local date `daysAgo` days back, and an instant on it: noon-to-noon arithmetic, so no clock change moves it. */
const day = (daysAgo: number) => new Date(Date.parse(`${formatInTimeZone(new Date(), timeZone, "yyyy-MM-dd")}T12:00:00Z`) - daysAgo * 86_400_000).toISOString().slice(0, 10);
const at = (clock: string, daysAgo = 2) => fromZonedTime(`${day(daysAgo)}T${clock}:00`, timeZone);

const times = (start: Date, end: Date) => ({ started_at: start, ended_at: end, duration_seconds: (end.getTime() - start.getTime()) / 1000 });

const stored = async (db: postgres.Sql, id: string) => (await db<{ started_at: Date; ended_at: Date; updated_at: Date }[]>`select started_at, ended_at, updated_at from time_entries where id = ${id}`)[0]!;
const storedRange = async (db: postgres.Sql, id: string) => {
  const { started_at, ended_at } = await stored(db, id);
  return [started_at, ended_at];
};

/** A 9 to 10 entry two days ago, its time editor open. */
async function openEditor(page: Page, db: postgres.Sql, workspace: Workspace) {
  const id = await addEntry(db, workspace, "Review", at("09:00"), at("10:00"));
  await page.goto("/tracker");
  await theRow(page).getByTitle("Edit start, end and date").click();
  return id;
}

const editor = (page: Page) => page.getByRole("dialog", { name: "Edit time" });
const field = (page: Page, name: "Date" | "Start time" | "End time") => editor(page).getByLabel(name);
const save = (page: Page) => editor(page).getByRole("button", { name: "Save", exact: true }).click();

/** The row's length is the one between the two times it shows, whichever it is showing. */
async function expectLengthOfTimes(page: Page) {
  const range = await theRow(page).getByTitle("Edit start, end and date").innerText();
  const [from, to] = [...range.matchAll(/(\d+):(\d\d) (AM|PM)/g)].map(([, h, m, half]) => ((Number(h) % 12) + (half === "PM" ? 12 : 0)) * 60 + Number(m));
  await expect(theRow(page).getByTestId("entry-duration")).toHaveText(`${Math.floor((to! - from!) / 60)}:${String((to! - from!) % 60).padStart(2, "0")}:00`);
}

test("an untouched Save writes nothing over newer times (CLK-418)", async ({ page, db, workspace }) => {
  const id = await openEditor(page, db, workspace);
  await changeElsewhere(page, db, id, times(at("08:00"), at("11:00")));
  const changed = await stored(db, id);

  await save(page);
  await expect(editor(page)).toHaveCount(0);
  // A tab's actions run one at a time, so once this read has landed a write sent by Save has landed too.
  await changeElsewhere(page, db, id, {});
  expect(await stored(db, id)).toEqual(changed);
  await expect(theRow(page).getByTitle("Edit start, end and date")).toHaveText("8:00 AM – 11:00 AM");
});

const typedAlone = [
  { name: "End time", text: "12:00", shows: ["08:00", "12:00"], saved: () => [at("08:00"), at("12:00")] },
  { name: "Start time", text: "07:30", shows: ["07:30", "11:00"], saved: () => [at("07:30"), at("11:00")] },
  { name: "Date", text: () => day(3), shows: ["08:00", "11:00"], saved: () => [at("08:00", 3), at("11:00", 3)] },
] as const;

for (const { name, text, shows, saved } of typedAlone) {
  test(`typing only the ${name.toLowerCase()} saves it and keeps the newer rest (CLK-418)`, async ({ page, db, workspace }) => {
    const id = await openEditor(page, db, workspace);
    await field(page, name).fill(typeof text === "function" ? text() : text);
    await changeElsewhere(page, db, id, times(at("08:00"), at("11:00")));

    await expect(field(page, "Start time")).toHaveValue(shows[0]);
    await expect(field(page, "End time")).toHaveValue(shows[1]);
    await save(page);
    await expect.poll(() => storedRange(db, id)).toEqual(saved());
  });
}

test("the day offset, the refusal and the overlap question use the newest times (CLK-418)", async ({ page, db, workspace }) => {
  await addEntry(db, workspace, "Workshop", at("12:00"), at("13:00"));
  const id = await addEntry(db, workspace, "Review", at("09:00"), at("10:00"));
  await page.goto("/tracker");
  const review = theRow(page).filter({ hasText: "Review" });
  await review.getByTitle("Edit start, end and date").click();

  // Overnight elsewhere: the untouched end is on the next day, and says so.
  await changeElsewhere(page, db, id, times(at("22:00", 3), at("01:00")), review);
  await expect(editor(page)).toHaveCount(0); // the row moved to the day before
  await review.getByTitle("Edit start, end and date").click();
  await expect(field(page, "End time")).toHaveValue("01:00");
  await expect(editor(page).locator("sup")).toHaveText("+1");

  // Back to the morning, with the end typed into the workshop: the question is about the start that will be saved.
  await db`update time_entries set ${db(times(at("09:00"), at("10:00")))} where id = ${id}`;
  await page.reload();
  await review.getByTitle("Edit start, end and date").click();
  await field(page, "End time").fill("12:30");
  await save(page);
  await expect(page.getByTestId("entry-confirm-overlap")).toContainText("Workshop");

  // A newer start takes the question with it: the next Save asks about the new times. The typed end now reads earlier than
  // the start, so what it asks is whether the entry ends the next day (CLK-432).
  await changeElsewhere(page, db, id, times(at("12:45"), at("12:50")), review);
  await expect(page.getByTestId("entry-confirm")).toHaveCount(0);
  await expect(field(page, "Start time")).toHaveValue("12:45");
  await save(page);
  await expect(editor(page).getByTestId("overnight-confirm")).toContainText("ends the next day");

  // A start on the typed end leaves no length: that question goes, and Save is refused.
  await changeElsewhere(page, db, id, times(at("12:30"), at("12:50")), review);
  await expect(editor(page).getByTestId("overnight-confirm")).toHaveCount(0);
  await save(page);
  await expect(editor(page).getByRole("alert")).toContainText("End time must be after start time.");

  await changeElsewhere(page, db, id, times(at("08:00"), at("10:00")), review);
  await expect(editor(page).getByRole("alert")).toHaveCount(0); // the refusal was about the older start
  await save(page);
  await page.getByRole("button", { name: "Save anyway" }).click();
  await expect.poll(() => storedRange(db, id)).toEqual([at("08:00"), at("12:30")]);
});

test("a typed time that the server's newer date would stretch to days is refused, and stays typed (CLK-418)", async ({ page, db, workspace }) => {
  const id = await openEditor(page, db, workspace);
  await field(page, "End time").fill("10:30");
  await save(page);
  await expect.poll(() => storedRange(db, id)).toEqual([at("09:00"), at("10:30")]);

  // The tab reads the move to three days before, but its row keeps its own times (CLK-413).
  await changeElsewhere(page, db, id, times(at("09:00", 5), at("10:30", 5)));
  const moved = await stored(db, id);
  await theRow(page).getByTitle("Edit start, end and date").click();
  await field(page, "End time").fill("11:00");
  await save(page);
  await expect(page.getByTestId("entry-toast")).toContainText("This entry changed somewhere else. Reload and try again.");
  await expect(field(page, "End time")).toHaveValue("11:00");
  expect(await stored(db, id)).toEqual(moved);
});

test("a row this tab has already edited sends only the typed time (CLK-418)", async ({ page, db, workspace }) => {
  const id = await openEditor(page, db, workspace);
  await field(page, "End time").fill("10:30");
  await save(page);
  await expect.poll(() => storedRange(db, id)).toEqual([at("09:00"), at("10:30")]);
  // Answered, not only stored: a focus read asked before the answer gives way to the answer's page.
  await expect(field(page, "End time")).toHaveCount(0);

  // The row goes on showing this tab's own times (CLK-413), so the editor can't know the newer start.
  await changeElsewhere(page, db, id, times(at("08:00"), at("10:30")));
  await expectLengthOfTimes(page);
  await theRow(page).getByTitle("Edit start, end and date").click();
  await field(page, "End time").fill("11:00");
  await save(page);
  await expect.poll(() => storedRange(db, id)).toEqual([at("08:00"), at("11:00")]);
});
