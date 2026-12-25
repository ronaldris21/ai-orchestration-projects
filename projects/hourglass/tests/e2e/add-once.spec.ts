// CLK-423: an add whose answer never arrives is pressed again, and the entry is stored once. Once an add has been
// answered, adding the same values again gives a second entry.
import type { Page } from "@playwright/test";
import type postgres from "postgres";
import { addDays, localDate, startOfLocalDay } from "../../src/lib/time";
import { expect, test, type Workspace } from "./fixtures/account";
import { addEntry, theRow } from "./fixtures/stale";
import { calendarOpened, watchFor } from "./helpers";

// A zone where today isn't Monday, so "yesterday" is in the week the tracker lists (see manual-entry.spec.ts).
const timeZone = ["UTC", "Pacific/Honolulu", "Pacific/Kiritimati"].find(
  (tz) => new Intl.DateTimeFormat("en-US", { timeZone: tz, weekday: "short" }).format(new Date()) !== "Mon",
)!;
test.use({ timezoneId: timeZone });

const DESCRIPTION = "Sent once";
const NO_ANSWER = "Couldn't reach the server. Try again.";

/** The server does the next write that carries `DESCRIPTION`, and its answer never arrives. */
async function loseNextAnswer(page: Page) {
  let lost = false;
  await page.route("**/{tracker,calendar}*", async (route) => {
    const request = route.request();
    if (lost || request.method() !== "POST" || !request.postData()?.includes(DESCRIPTION)) return route.fallback();
    lost = true;
    await route.fetch();
    await route.abort("connectionreset");
  });
}

const stored = async (db: postgres.Sql, workspace: Workspace) =>
  (await db<{ n: number }[]>`select count(*)::int as n from time_entries where workspace_id = ${workspace.id} and description = ${DESCRIPTION}`)[0]!.n;

const bar = (page: Page) => page.getByTestId("timer-bar");
const addButton = (page: Page) => bar(page).getByRole("button", { name: "Add", exact: true });
const addAnyway = (page: Page) => bar(page).getByRole("button", { name: "Add anyway" });
const toast = (page: Page) => page.getByTestId("timer-toast");
const yesterday = () => addDays(localDate(new Date(), timeZone), -1);

async function fillEntry(page: Page) {
  await bar(page).getByLabel("Description").fill(DESCRIPTION);
  await bar(page).getByLabel("Date", { exact: true }).fill(yesterday());
  await bar(page).getByLabel("Start time", { exact: true }).fill("09:00");
  await bar(page).getByLabel("End time", { exact: true }).fill("10:00");
}

async function openManualBar(page: Page) {
  await page.goto("/tracker");
  await bar(page).getByRole("button", { name: "Manual mode" }).click();
  await fillEntry(page);
}

/**
 * Presses Add again after the lost answer. Before CLK-423 this asked about the overlap with the copy already stored, and
 * the yes doubled the hours; the yes is given here so that the count shows it.
 */
async function addAgain(page: Page) {
  const asked = await watchFor(page, '[data-testid="entry-confirm"]');
  await addButton(page).click();
  const added = toast(page).filter({ hasText: "Added" });
  await expect(added.or(addAnyway(page))).toBeVisible();
  if (await addAnyway(page).isVisible()) await addAnyway(page).click();
  await expect(added).toBeVisible();
  return asked;
}

/** The same values once more, on purpose: the bar asks about the overlap, and the yes stores a second entry. */
async function addOnPurpose(page: Page) {
  await fillEntry(page);
  await addButton(page).click();
  await addAnyway(page).click();
  await expect(bar(page).getByLabel("Description")).toHaveValue("");
}

test("tracker: Add whose answer is lost, pressed again, stores one entry; the same values on purpose store another", async ({ page, db, workspace }) => {
  await openManualBar(page);
  await loseNextAnswer(page);
  await addButton(page).click();
  await expect(toast(page)).toHaveText(NO_ANSWER);
  expect(await stored(db, workspace)).toBe(1); // the server did it

  const asked = await addAgain(page);
  expect(await stored(db, workspace)).toBe(1);
  expect(await asked()).toBe(false);
  await expect(theRow(page)).toHaveCount(1);

  await addOnPurpose(page);
  await expect(theRow(page)).toHaveCount(2);
  expect(await stored(db, workspace)).toBe(2);
});

test("tracker: Add anyway whose answer is lost, pressed again, stores one entry", async ({ page, db, workspace }) => {
  const nine = startOfLocalDay(yesterday(), timeZone).getTime() + 9 * 3_600_000;
  await addEntry(db, workspace, "Already there", new Date(nine), new Date(nine + 3_600_000));
  await openManualBar(page);
  await addButton(page).click();
  await expect(addAnyway(page)).toBeVisible();
  await loseNextAnswer(page);
  await addAnyway(page).click();
  await expect(toast(page)).toHaveText(NO_ANSWER);
  expect(await stored(db, workspace)).toBe(1);

  const asked = await addAgain(page);
  expect(await stored(db, workspace)).toBe(1);
  expect(await asked()).toBe(false);
  await expect(theRow(page)).toHaveCount(2);
});

const WEEK = "/calendar?view=week&date=2026-03-11";
const MON = "2026-03-09";

test("calendar: Save anyway whose answer is lost, pressed again, stores one entry", async ({ page, db, workspace }) => {
  const nine = startOfLocalDay(MON, timeZone).getTime() + 9 * 3_600_000;
  await addEntry(db, workspace, "Already there", new Date(nine), new Date(nine + 3_600_000));
  await page.goto(WEEK);
  await calendarOpened(page);
  const dialog = page.getByRole("dialog", { name: "Add entry" });
  const saveAnyway = dialog.getByRole("button", { name: "Save anyway" });
  const blocks = page.getByTestId("calendar-block");
  const open = async () => {
    await page.getByRole("button", { name: "Add entry on Monday, March 9" }).click();
    await dialog.getByLabel("Description").fill(DESCRIPTION);
    await dialog.getByRole("button", { name: "Save" }).click();
    await expect(saveAnyway).toBeVisible();
  };

  await open();
  await loseNextAnswer(page);
  await saveAnyway.click();
  await expect(dialog.getByText(NO_ANSWER)).toBeVisible();
  expect(await stored(db, workspace)).toBe(1);

  await saveAnyway.click(); // the question is still up, with what was typed
  await expect(dialog).toBeHidden();
  await expect(blocks.filter({ hasText: DESCRIPTION })).toHaveCount(1);
  expect(await stored(db, workspace)).toBe(1);

  await open();
  await saveAnyway.click();
  await expect(dialog).toBeHidden();
  await expect(blocks).toHaveCount(3);
  expect(await stored(db, workspace)).toBe(2);
});
