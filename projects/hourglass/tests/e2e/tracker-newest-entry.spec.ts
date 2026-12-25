import type { Page, Route } from "@playwright/test";
import type postgres from "postgres";
import { expect, test } from "./fixtures/account";
import { addEntry, changeElsewhere, theRow } from "./fixtures/stale";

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

/** The list's own read is a POST whose one argument is the day it starts on. */
const isListRead = (route: Route) => /^\["\d{4}-\d\d-\d\d"\]$/.test(route.request().postData() ?? "");

/** Holds each POST that `which` picks until `release` is called. A read is answered by the server first, a write is not sent. */
async function hold(page: Page, which: (route: Route) => boolean) {
  const gate = { held: false, release: () => {} };
  const open = new Promise<void>((resolve) => (gate.release = resolve));
  await page.route("**/tracker*", async (route) => {
    if (route.request().method() !== "POST" || !which(route)) return route.fallback();
    const answer = isListRead(route) ? await route.fetch() : null;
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
  const write = await hold(page, (route) => !isListRead(route) && /"billable"/.test(route.request().postData() ?? ""));
  const read = await hold(page, isListRead);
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
