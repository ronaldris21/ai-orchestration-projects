import type { BrowserContext, Page } from "@playwright/test";
import { formatInTimeZone } from "date-fns-tz";
import type postgres from "postgres";
import { expect, test } from "./fixtures/account";
import { addEntry as add, changeElsewhere, theRow } from "./fixtures/stale";

// CLK-398 and CLK-372: what the tracker holds from earlier (an open editor, a question) against an entry that changed since.
const timeZone = "America/New_York";
test.use({ timezoneId: timeZone });

const ago = (minutes: number) => new Date(Math.floor(Date.now() / 60_000 - minutes) * 60_000);

const stored = async (db: postgres.Sql, id: string) => (await db<{ description: string; ended_at: Date; duration_seconds: number }[]>`select description, ended_at, duration_seconds from time_entries where id = ${id}`)[0]!;

const leave = {
  Enter: (page: Page) => page.keyboard.press("Enter"),
  Tab: (page: Page) => page.keyboard.press("Tab"),
  "a click elsewhere": (page: Page) => page.getByRole("heading", { name: "Time tracker" }).click(),
};

for (const [how, leaveEditor] of Object.entries(leave)) {
  test(`an untouched description editor left by ${how} writes nothing over a newer text (CLK-398)`, async ({ page, db, workspace }) => {
    const id = await add(db, workspace, "Old text", ago(180), ago(120));
    await page.goto("/tracker");
    await theRow(page).getByTitle("Edit description").click();
    await changeElsewhere(page, db, id, { description: "Changed elsewhere" });

    await leaveEditor(page);
    await expect(page.getByLabel("Edit description")).toHaveCount(0);
    await expect(theRow(page).getByTitle("Edit description")).toHaveText("Changed elsewhere");
    expect((await stored(db, id)).description).toBe("Changed elsewhere");
  });
}

test("an untouched duration editor writes nothing over a newer end (CLK-398)", async ({ page, db, workspace }) => {
  const start = ago(300);
  const id = await add(db, workspace, "Review", start, new Date(start.getTime() + 3_600_000));
  await page.goto("/tracker");
  await theRow(page).getByTitle("Edit duration").click();
  const end = new Date(start.getTime() + 7_200_000);
  await changeElsewhere(page, db, id, { ended_at: end, duration_seconds: 7200 });

  await page.keyboard.press("Enter");
  // A tab's actions run one at a time, so once this read has landed a write sent by Enter has landed too.
  await changeElsewhere(page, db, id, {});
  await expect(theRow(page).getByTestId("entry-duration")).toHaveText("2:00:00");
  expect((await stored(db, id)).ended_at).toEqual(end);
});

test("typed text is saved after a newer read, and text put back by hand is not (CLK-398)", async ({ page, db, workspace }) => {
  const id = await add(db, workspace, "Old text", ago(180), ago(120));
  await page.goto("/tracker");
  const editor = page.getByLabel("Edit description");

  await theRow(page).getByTitle("Edit description").click();
  await editor.fill("Typed here");
  await changeElsewhere(page, db, id, { description: "Changed elsewhere" });
  await expect(editor).toHaveValue("Typed here");
  await page.keyboard.press("Enter");
  await expect(theRow(page).getByTitle("Edit description")).toHaveText("Typed here");
  await expect.poll(async () => (await stored(db, id)).description).toBe("Typed here");

  await page.reload();
  await theRow(page).getByTitle("Edit description").click();
  await editor.fill("Typed by mistake");
  await changeElsewhere(page, db, id, { description: "Changed again" });
  await editor.fill("Typed here");
  await page.keyboard.press("Enter");
  await expect(theRow(page).getByTitle("Edit description")).toHaveText("Changed again");
  expect((await stored(db, id)).description).toBe("Changed again");
});

const stopIn = {
  "this tab": async (page: Page) => page,
  "another tab": async (_: Page, context: BrowserContext) => {
    const other = await context.newPage();
    await other.goto("/tracker");
    return other;
  },
};

for (const [where, tabThatStops] of Object.entries(stopIn)) {
  test(`the overlap question shows the end of a timer stopped in ${where}, not "now" (CLK-372)`, async ({ page, context, db, workspace }) => {
    // The copy slot, right after the original, is in the past and under the running timer.
    const started = ago(90);
    await add(db, workspace, "Workshop", ago(180), ago(120));
    const running = await add(db, workspace, "Long run", started, null);
    await page.goto("/tracker");
    await theRow(page).filter({ hasText: "Workshop" }).getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Duplicate" }).click();
    const line = page.getByTestId("entry-confirm-overlap");
    await expect(line).toHaveText(/– now$/);

    const tab = await tabThatStops(page, context);
    await tab.getByTestId("timer-bar").getByRole("button", { name: "Stop" }).click();
    await expect.poll(async () => (await stored(db, running)).ended_at).not.toBeNull();

    // A date comes first when the timer started the day before.
    const clock = (at: Date) => formatInTimeZone(at, timeZone, "h:mm a");
    const ended = (await stored(db, running)).ended_at;
    await expect(line).toHaveText(new RegExp(`^Long run(.+, )?${clock(started)} – (.+, )?${clock(ended)}$`));
    await page.getByRole("button", { name: "Duplicate anyway" }).click();
    await expect(theRow(page)).toHaveCount(3);
  });
}
