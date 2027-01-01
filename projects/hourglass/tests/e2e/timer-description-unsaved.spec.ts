// CLK-483: a description typed in the timer bar survives a save that the cut connection lost.
import type { Page } from "@playwright/test";
import type postgres from "postgres";
import { expect, test, type Workspace } from "./fixtures/account";

const TYPED = "Deep work, the second part";

const bar = (page: Page) => page.getByTestId("timer-bar");
const description = (page: Page) => bar(page).getByRole("textbox", { name: "Description" });
const unsaved = (page: Page) => page.getByTestId("timer-description-unsaved");

async function stored(db: postgres.Sql, id: string): Promise<string> {
  const [row] = await db<{ description: string }[]>`select description from time_entries where id = ${id}`;
  return row!.description;
}

/** A running timer on the tracker, and `TYPED` put in its field with the network off. The save has failed by then. */
async function typeOffline(page: Page, db: postgres.Sql, workspace: Workspace): Promise<string> {
  const [row] = await db<{ id: string }[]>`insert into time_entries (workspace_id, user_id, description, started_at)
    values (${workspace.id}, ${workspace.userId}, 'Deep work', date_trunc('second', now()) - interval '1 hour') returning id`;
  await page.goto("/tracker");
  await expect(bar(page).getByRole("button", { name: "Stop" })).toBeEnabled();
  await page.context().setOffline(true);
  const failed = page.waitForEvent("requestfailed", (r) => r.method() === "POST" && (r.postData() ?? "").includes(TYPED));
  await description(page).fill(TYPED);
  await description(page).blur();
  await failed;
  return row!.id;
}

test("stays in the field, is said to be unsaved, and is saved when the connection is back", async ({ page, db, workspace }) => {
  const id = await typeOffline(page, db, workspace);
  await expect.soft(unsaved(page)).toContainText("isn't saved");
  await expect(description(page)).toHaveValue(TYPED);
  expect(await stored(db, id)).toBe("Deep work");

  await page.context().setOffline(false);
  await expect.poll(() => stored(db, id)).toBe(TYPED);
  await expect(unsaved(page)).toHaveCount(0);
  await expect(description(page)).toHaveValue(TYPED);
});

test("is not written over one changed elsewhere meanwhile until Enter says so", async ({ page, db, workspace }) => {
  const id = await typeOffline(page, db, workspace);
  await db`update time_entries set description = 'Written in another tab' where id = ${id}`;
  await page.context().setOffline(false);

  await expect(unsaved(page)).toContainText("changed elsewhere to “Written in another tab”");
  await expect(description(page)).toHaveValue(TYPED);
  await description(page).focus();
  await description(page).blur();
  expect(await stored(db, id)).toBe("Written in another tab");

  await description(page).press("Enter");
  await expect.poll(() => stored(db, id)).toBe(TYPED);
  await expect(unsaved(page)).toHaveCount(0);
});

test("can still be copied when the timer has ended meanwhile", async ({ page, db, workspace }) => {
  const id = await typeOffline(page, db, workspace);
  await db`update time_entries set ended_at = started_at + interval '30 minutes', duration_seconds = 1800 where id = ${id}`;
  await page.context().setOffline(false);

  const dropped = page.getByTestId("timer-description-dropped");
  await expect(dropped).toContainText(TYPED);
  await expect(bar(page)).toHaveAttribute("data-state", "idle");
  expect(await stored(db, id)).toBe("Deep work");
  await dropped.getByRole("button", { name: "Dismiss" }).click();
  await expect(dropped).toHaveCount(0);
});

test("keeps what was typed while the resend was on its way", async ({ page, db, workspace }) => {
  const id = await typeOffline(page, db, workspace);
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  let resent = () => {};
  const resend = new Promise<void>((done) => (resent = done));
  await page.route("**/tracker", async (route) => {
    if (!(route.request().postData() ?? "").includes(TYPED)) return route.continue();
    resent();
    await held;
    await route.continue();
  });
  await page.context().setOffline(false);
  await resend;

  await description(page).fill(`${TYPED}, and more`);
  await description(page).blur();
  release();
  await expect.poll(() => stored(db, id)).toBe(`${TYPED}, and more`);
  await expect(unsaved(page)).toHaveCount(0);
});

test("is not written over one changed elsewhere by a Stop when no action gets through", async ({ page, db, workspace }) => {
  const id = await typeOffline(page, db, workspace);
  // Reads and saves are actions and get no answer; the Stop is a route of its own.
  await page.route("**/tracker", (route) => (route.request().headers()["next-action"] ? route.abort() : route.continue()));
  await db`update time_entries set description = 'Written in another tab' where id = ${id}`;
  await page.context().setOffline(false);
  await bar(page).getByRole("button", { name: "Stop" }).click();

  const dropped = page.getByTestId("timer-description-dropped");
  await expect(dropped).toContainText("may not have been saved");
  await expect(dropped).toContainText(TYPED);
  await expect.poll(async () => (await db`select ended_at from time_entries where id = ${id}`)[0]!.ended_at).not.toBeNull();
  expect(await stored(db, id)).toBe("Written in another tab");
});
