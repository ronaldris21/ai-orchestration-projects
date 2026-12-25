import type { Locator, Page, Route } from "@playwright/test";
import type postgres from "postgres";
import { expect, test } from "./fixtures/account";
import { addEntry, changeElsewhere, isListRead, theRow } from "./fixtures/stale";

// CLK-413: a tab that has edited an entry, against what was saved since: the row shows the newest saved value.
const ago = (minutes: number) => new Date(Math.floor(Date.now() / 60_000 - minutes) * 60_000);

const description = async (db: postgres.Sql, id: string) => (await db<{ description: string }[]>`select description from time_entries where id = ${id}`)[0]!.description;

const text = (page: Page) => theRow(page).getByTitle("Edit description");
const billable = (page: Page) => theRow(page).getByRole("button", { name: "Billable" });
const comeBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

async function describeAs(page: Page, value: string) {
  await text(page).click();
  await page.getByLabel("Edit description").fill(value);
  await page.keyboard.press("Enter");
}

/** A tracker on one finished entry, "Old text". */
async function openOn(page: Page, db: postgres.Sql, workspace: Parameters<typeof addEntry>[1]) {
  const id = await addEntry(db, workspace, "Old text", ago(180), ago(120));
  await page.goto("/tracker");
  await expect(text(page)).toHaveText("Old text");
  return id;
}

/** Holds each POST that `which` picks until `release` is called. A read is answered by the server first, a write is not sent. */
async function hold(page: Page, which: (route: Route) => boolean) {
  const gate = { held: false, release: () => {} };
  const open = new Promise<void>((resolve) => (gate.release = resolve));
  await page.route("**/tracker*", async (route) => {
    if (route.request().method() !== "POST" || !which(route)) return route.fallback();
    const answer = isListRead(route.request()) ? await route.fetch() : null;
    gate.held = true;
    await open;
    return answer ? route.fulfill({ response: answer }) : route.fallback();
  });
  return gate;
}

test("the tab you come back to shows what another tab saved over your own edit (CLK-413)", async ({ page, context, db, workspace }) => {
  const id = await openOn(page, db, workspace);
  await describeAs(page, "From A");
  await expect.poll(() => description(db, id)).toBe("From A");

  const other = await context.newPage();
  await other.goto("/tracker");
  await describeAs(other, "From B");
  await theRow(other).getByTitle("Edit duration").click();
  await other.getByLabel("Edit duration").fill("2:00");
  await other.keyboard.press("Enter");
  await expect(theRow(other).getByTestId("entry-duration")).toHaveText("2:00:00");
  await expect.poll(() => description(db, id)).toBe("From B");

  await comeBack(page);
  await expect(text(page)).toHaveText("From B");
  await expect(theRow(page).getByTestId("entry-duration")).toHaveText("2:00:00");

  await db`delete from time_entries where id = ${id}`;
  await comeBack(page);
  await expect(theRow(page)).toHaveCount(0);
});

test("coming back while your own save is unanswered still brings the newer value (CLK-413)", async ({ page, db, workspace }) => {
  const id = await openOn(page, db, workspace);
  let answer = () => {};
  const answered = new Promise<void>((resolve) => (answer = resolve));
  let written = false;
  await page.route("**/tracker*", async (route) => {
    if (route.request().method() !== "POST" || written) return route.fallback();
    const response = await route.fetch();
    written = true;
    await answered;
    return route.fulfill({ response });
  });
  await billable(page).click();
  await expect.poll(() => written).toBe(true);

  await db`update time_entries set description = 'From B' where id = ${id}`;
  await comeBack(page);
  answer();
  await expect(text(page)).toHaveText("From B");
});

test("what is being typed is kept when you come back to the tab (CLK-413)", async ({ page, db, workspace }) => {
  const id = await openOn(page, db, workspace);
  await describeAs(page, "From A");
  await expect.poll(() => description(db, id)).toBe("From A");

  await text(page).click();
  await page.getByLabel("Edit description").fill("Still typing");
  await changeElsewhere(page, db, id, { description: "From B" });
  await expect(page.getByLabel("Edit description")).toHaveValue("Still typing");
  await page.keyboard.press("Enter");
  await expect.poll(() => description(db, id)).toBe("Still typing");
  await expect(text(page)).toHaveText("Still typing");
});

test("a change just made is not replaced by a read asked before it (CLK-413)", async ({ page, db, workspace }) => {
  const id = await openOn(page, db, workspace);
  const write = await hold(page, (route) => !isListRead(route.request()) && /"billable"/.test(route.request().postData() ?? ""));
  const read = await hold(page, (route) => isListRead(route.request()));
  await comeBack(page);
  await expect.poll(() => read.held).toBe(true);
  await billable(page).click();
  read.release();
  // The write is sent once the read has been answered (a tab's actions run one at a time), so the read is in by now.
  await expect.poll(() => write.held).toBe(true);
  await expect(billable(page)).toHaveAttribute("aria-pressed", "true");
  write.release();
  await expect.poll(async () => (await db<{ billable: boolean }[]>`select billable from time_entries where id = ${id}`)[0]!.billable).toBe(true);
  await expect(billable(page)).toHaveAttribute("aria-pressed", "true");
});

test("a save that fails offline does not leave the old text over a newer one (CLK-413)", async ({ page, db, workspace }) => {
  const id = await openOn(page, db, workspace);
  await db`update time_entries set description = 'From B' where id = ${id}`;
  await page.route("**/tracker*", (route) => (route.request().method() === "POST" ? route.abort("internetdisconnected") : route.fallback()));
  await describeAs(page, "Never sent");
  await expect(page.getByTestId("entry-toast")).toBeVisible();

  await page.unroute("**/tracker*");
  await comeBack(page);
  await expect(text(page)).toHaveText("From B");
});

test.describe("a row with something open in it, against an entry that moved or went elsewhere (CLK-413)", () => {
  test.use({ timezoneId: "UTC" });

  const HOUR = 3_600_000;
  const noon = (daysAgo: number) => new Date(Math.floor(Date.now() / 86_400_000 - daysAgo) * 86_400_000 + 12 * HOUR);
  const startingAt = (start: Date) => ({ started_at: start, ended_at: new Date(start.getTime() + HOUR), duration_seconds: 3600 });
  /** The row under test: by what it is not, since an open description field takes the text a row is found by. */
  const review = (page: Page) => theRow(page).filter({ hasNotText: /Marker|Workshop/ });
  /** The heading of the day the row is listed under. */
  const dayOfRow = (page: Page) => page.getByTestId("entry-day").filter({ has: page.getByTestId("entry-row") }).locator("h3");
  const range = async (db: postgres.Sql, id: string) => {
    const [row] = await db<{ started_at: Date; ended_at: Date }[]>`select started_at, ended_at from time_entries where id = ${id}`;
    return [row!.started_at, row!.ended_at];
  };

  async function openReview(page: Page, db: postgres.Sql, workspace: Parameters<typeof addEntry>[1]) {
    const id = await addEntry(db, workspace, "Review", noon(2), new Date(noon(2).getTime() + HOUR));
    await page.goto("/tracker");
    await expect(review(page)).toBeVisible();
    return { id, day: await dayOfRow(page).innerText() };
  }

  type Opened = { typed: Locator; value: string };
  const editors: Record<string, (page: Page) => Promise<Opened>> = {
    "time editor": async (page) => {
      await review(page).getByTitle("Edit start, end and date").click();
      const typed = page.getByRole("dialog", { name: "Edit time" }).getByLabel("End time");
      await typed.fill("15:30");
      return { typed, value: "15:30" };
    },
    "description field": async (page) => {
      await review(page).getByTitle("Edit description").click();
      const typed = page.getByLabel("Edit description");
      await typed.fill("Still typing");
      return { typed, value: "Still typing" };
    },
    "duration field": async (page) => {
      await review(page).getByTitle("Edit duration").click();
      const typed = page.getByLabel("Edit duration");
      await typed.fill("1:45");
      return { typed, value: "1:45" };
    },
    "project search": async (page) => {
      await review(page).getByTestId("project-picker").click();
      const typed = page.getByRole("dialog", { name: "Choose a project" }).getByRole("combobox");
      await typed.fill("Half a name");
      return { typed, value: "Half a name" };
    },
  };

  /** This tab saves the row's own times first, so it shows them over the list's. */
  async function saveTimesHere(page: Page) {
    await review(page).getByTitle("Edit duration").click();
    await page.getByLabel("Edit duration").fill("2:00");
    await page.keyboard.press("Enter");
    await expect(review(page).getByTestId("entry-duration")).toHaveText("2:00:00");
  }

  const cases = [
    ["time editor", false],
    ["time editor", true],
    ["description field", false],
    ["description field", true],
    ["duration field", false],
    ["project search", false],
  ] as const;

  for (const [name, savedHere] of cases) {
    test(`the ${name}${savedHere ? " of a row whose times were saved here" : ""} stays where it is over a move to another day, until closed`, async ({ page, db, workspace }) => {
      const { id, day } = await openReview(page, db, workspace);
      if (savedHere) await saveTimesHere(page);
      const { typed, value } = await editors[name]!(page);

      await changeElsewhere(page, db, id, startingAt(noon(3)), review(page));
      await expect(typed).toHaveValue(value);
      await expect(dayOfRow(page)).toHaveText(day);

      await page.keyboard.press("Escape");
      await expect(typed).toHaveCount(0);
      await expect(dayOfRow(page)).not.toHaveText(day);
    });
  }

  test("Save from the held time editor writes only what was typed, on the day the entry is on now", async ({ page, db, workspace }) => {
    const { id, day } = await openReview(page, db, workspace);
    const { typed } = await editors["time editor"]!(page);
    await changeElsewhere(page, db, id, startingAt(noon(3)), review(page));
    await expect(page.getByRole("dialog", { name: "Edit time" }).getByLabel("Date")).toHaveValue(noon(3).toISOString().slice(0, 10));

    await page.getByRole("dialog", { name: "Edit time" }).getByRole("button", { name: "Save", exact: true }).click();
    await expect(typed).toHaveCount(0);
    expect(await range(db, id)).toEqual([noon(3), new Date(noon(3).getTime() + 3.5 * HOUR)]);
    await expect(dayOfRow(page)).not.toHaveText(day);
  });

  test("the overlap question stays with its row until it is answered", async ({ page, db, workspace }) => {
    await addEntry(db, workspace, "Workshop", new Date(noon(2).getTime() + 2 * HOUR), new Date(noon(2).getTime() + 3 * HOUR));
    const id = await addEntry(db, workspace, "Review", noon(2), new Date(noon(2).getTime() + HOUR));
    await page.goto("/tracker");
    const asked = theRow(page).filter({ hasText: "Review" }); // the question names the other entry
    await asked.getByTitle("Edit duration").click();
    await page.getByLabel("Edit duration").fill("2:30");
    await page.keyboard.press("Enter");
    await expect(asked.getByTestId("entry-confirm-overlap")).toBeVisible();
    const days = page.getByTestId("entry-day");
    await expect(days).toHaveCount(1);

    await changeElsewhere(page, db, id, startingAt(noon(3)), asked);
    await expect(asked.getByTestId("entry-confirm-overlap")).toBeVisible();
    await expect(days).toHaveCount(1);

    await asked.getByRole("button", { name: "Cancel" }).click();
    await expect(days).toHaveCount(2);
  });

  test("a save from a held row that has to ask shows its question there", async ({ page, db, workspace }) => {
    await addEntry(db, workspace, "Workshop", new Date(noon(3).getTime() + 2 * HOUR), new Date(noon(3).getTime() + 3 * HOUR));
    const id = await addEntry(db, workspace, "Review", noon(2), new Date(noon(2).getTime() + HOUR));
    await page.goto("/tracker");
    const asked = theRow(page).filter({ hasText: "Review" });
    const headings = await page.getByTestId("entry-day").locator("h3").allInnerTexts();
    await asked.getByTitle("Edit duration").click();
    await changeElsewhere(page, db, id, startingAt(noon(3)), asked);

    await page.getByLabel("Edit duration").fill("2:30");
    await page.keyboard.press("Enter");
    await expect(asked.getByTestId("entry-confirm-overlap")).toBeVisible();
    await expect(page.getByTestId("entry-day").locator("h3")).toHaveText(headings);

    await asked.getByRole("button", { name: "Save anyway" }).click();
    await expect.poll(() => range(db, id)).toEqual([noon(3), new Date(noon(3).getTime() + 2.5 * HOUR)]);
    await expect(page.getByTestId("entry-day")).toHaveCount(1);
  });

  test("a move that arrives with a save's own page leaves the open editor alone too", async ({ page, db, workspace }) => {
    const { id, day } = await openReview(page, db, workspace);
    const write = await hold(page, (route) => /"billable"/.test(route.request().postData() ?? ""));
    await billable(page).click();
    await expect.poll(() => write.held).toBe(true);
    const { typed, value } = await editors["time editor"]!(page);

    await db`update time_entries set ${db({ ...startingAt(noon(3)), description: "Review, moved" })} where id = ${id}`;
    write.release();
    await expect(review(page)).toContainText("Review, moved");
    await expect(typed).toHaveValue(value);
    await expect(dayOfRow(page)).toHaveText(day);
  });

  /** Another entry the list shows: its `$` flipping says the read is on screen. */
  async function openWithMarker(page: Page, db: postgres.Sql, workspace: Parameters<typeof addEntry>[1]) {
    const marker = await addEntry(db, workspace, "Marker", noon(1), new Date(noon(1).getTime() + HOUR));
    const id = await addEntry(db, workspace, "Review", noon(2), new Date(noon(2).getTime() + HOUR));
    await page.goto("/tracker");
    const readLands = () => changeElsewhere(page, db, marker, {}, theRow(page).filter({ hasText: "Marker" }));
    return { id, readLands };
  }

  test("a row deleted elsewhere keeps its open editor, and goes once a save is refused", async ({ page, db, workspace }) => {
    const { id, readLands } = await openWithMarker(page, db, workspace);
    const { typed, value } = await editors["description field"]!(page);

    await db`delete from time_entries where id = ${id}`;
    await readLands();
    await expect(typed).toHaveValue(value);

    await page.keyboard.press("Enter");
    await expect(page.getByTestId("entry-toast")).toContainText("Time entry not found.");
    await expect(review(page)).toHaveCount(0);
  });

  test("a row moved out of the loaded days keeps its open editor; its stale start is refused, not stretched", async ({ page, db, workspace }) => {
    const { id, readLands } = await openWithMarker(page, db, workspace);
    const { typed, value } = await editors["time editor"]!(page);

    await db`update time_entries set ${db(startingAt(noon(40)))} where id = ${id}`;
    await readLands();
    await expect(typed).toHaveValue(value);

    await page.getByRole("dialog", { name: "Edit time" }).getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByTestId("entry-toast")).toContainText("This entry's times changed somewhere else");
    await expect(typed).toHaveValue(value);
    // The open editor has where the entry is now, though the list no longer holds it (CLK-422).
    await expect(page.getByRole("dialog", { name: "Edit time" }).getByLabel("Date")).toHaveValue(noon(40).toISOString().slice(0, 10));
    expect(await range(db, id)).toEqual([noon(40), new Date(noon(40).getTime() + HOUR)]);

    await page.keyboard.press("Escape");
    await expect(review(page)).toHaveCount(0);
  });
});
