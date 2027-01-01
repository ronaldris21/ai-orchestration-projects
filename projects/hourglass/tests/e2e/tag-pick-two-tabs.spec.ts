// CLK-433: a tag pick says what was added and removed, so a tab that has not read the entry again since another tab
// tagged it keeps that tag.
import type { Locator, Page } from "@playwright/test";
import type postgres from "postgres";
import { expect, test, type Workspace } from "./fixtures/account";
import { addEntry, theRow } from "./fixtures/stale";

const savedTags = async (db: postgres.Sql, workspace: Workspace) =>
  (await db<{ name: string }[]>`select t.name from time_entry_tags l join tags t on t.id = l.tag_id where l.workspace_id = ${workspace.id} order by t.name`).map((r) => r.name);

/** An entry tagged "Design", finished or a running timer, beside the unused tag "Urgent". */
async function seed(db: postgres.Sql, workspace: Workspace, running: boolean) {
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000);
  const entry = await addEntry(db, workspace, "Review", hoursAgo(2), running ? null : hoursAgo(1));
  const tags = await db<{ id: string; name: string }[]>`insert into tags (workspace_id, name) values (${workspace.id}, 'Design'), (${workspace.id}, 'Urgent') returning id, name`;
  const design = tags.find((t) => t.name === "Design")!;
  await db`insert into time_entry_tags (time_entry_id, tag_id, workspace_id) values (${entry}, ${design.id}, ${workspace.id})`;
}

const picker = (place: Locator) => place.getByTestId("tag-picker");

async function toggle(page: Page, place: Locator, tag: string) {
  await picker(place).click();
  await page.getByRole("option", { name: tag, exact: true }).click();
  await page.keyboard.press("Escape");
}

const places = [
  { where: "a list row", running: false, place: (page: Page) => theRow(page) },
  { where: "the running timer", running: true, place: (page: Page) => page.getByTestId("timer-bar") },
];

const picks = [
  // The tab adds the second tag to an entry that had none of its own, or takes its own off.
  { name: "adding a tag", own: false, tag: "Design", kept: ["Design", "Urgent"] },
  { name: "removing a tag", own: true, tag: "Design", kept: ["Urgent"] },
];

for (const { where, running, place } of places) {
  for (const { name, own, tag, kept } of picks) {
    test(`${name} on ${where} keeps the tag another tab added (CLK-433)`, async ({ page, browser, db, workspace }) => {
      await seed(db, workspace, running);
      if (!own) await db`delete from time_entry_tags where workspace_id = ${workspace.id}`;
      const before = own ? "Tags: Design. Change" : "Tags: none. Choose";

      // This tab's clock stops, so that the timer bar's read every 5 s can't come before its pick.
      await page.clock.install();
      await page.goto("/tracker");
      await expect(picker(place(page))).toHaveAccessibleName(before);
      await page.clock.pauseAt(Date.now() + 60_000);

      // The other tab has a context of its own: a context's pages share one clock.
      const other = await (await browser.newContext()).newPage();
      await other.goto("/tracker");
      await toggle(other, place(other), "Urgent");
      await expect.poll(() => savedTags(db, workspace)).toEqual(own ? ["Design", "Urgent"] : ["Urgent"]);

      // A paused clock stalls the popover too. The next read is still seconds of the clock's time away.
      await page.clock.resume();
      await expect(picker(place(page))).toHaveAccessibleName(before);
      await toggle(page, place(page), tag);
      await expect.poll(() => savedTags(db, workspace)).toEqual(kept);

      await page.reload();
      await expect(picker(place(page))).toHaveAccessibleName(`Tags: ${kept.join(", ")}. Change`);
      await other.context().close();
    });
  }
}
