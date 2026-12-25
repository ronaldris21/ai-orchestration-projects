// An entry that changes elsewhere while this tab holds something from before (CLK-398, CLK-418).
import type { Page, Request } from "@playwright/test";
import type postgres from "postgres";
import { expect, type Workspace } from "./account";

/** A finished entry; `end` null is a running timer. */
export async function addEntry(db: postgres.Sql, workspace: Workspace, description: string, start: Date, end: Date | null) {
  const seconds = end && (end.getTime() - start.getTime()) / 1000;
  const [row] = await db<{ id: string }[]>`insert into time_entries (workspace_id, user_id, description, billable, started_at, ended_at, duration_seconds)
    values (${workspace.id}, ${workspace.userId}, ${description}, false, ${start}, ${end}, ${seconds}) returning id`;
  return row!.id;
}

export const theRow = (page: Page) => page.getByTestId("entry-row");

/** The list's own read is a POST whose one argument is the day it starts on. */
export const isListRead = (request: Request) => request.method() === "POST" && /^\["\d{4}-\d\d-\d\d"\]$/.test(request.postData() ?? "");

type Changes = { description?: string; started_at?: Date; ended_at?: Date; duration_seconds?: number };

/**
 * Another tab changes the entry, and this one reads its list again, as it does on focus. The change also turns billable
 * over, so the `$` of `row` shows that the read has landed while an editor is still open.
 */
export async function changeElsewhere(page: Page, db: postgres.Sql, id: string, changes: Changes, row = theRow(page)) {
  const billable = row.getByRole("button", { name: "Billable" });
  const was = await billable.getAttribute("aria-pressed");
  await db`update time_entries set ${db({ ...changes, billable: was !== "true" })} where id = ${id}`;
  const read = page.waitForResponse((response) => isListRead(response.request()));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await read; // on a busy host the answer can take longer than the check below waits (CLK-413)
  await expect(billable).toHaveAttribute("aria-pressed", String(was !== "true"));
}
