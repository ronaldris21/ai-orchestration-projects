import type { Locator } from "@playwright/test";
import type postgres from "postgres";
import { addDays, localDate } from "../../src/lib/time";
import { expect, test, type Workspace } from "./fixtures/account";

async function seedCatalog(db: postgres.Sql, workspace: Workspace) {
  const ws = workspace.id;
  const [client] = await db<{ id: string }[]>`insert into clients (workspace_id, name) values (${ws}, 'Northwind') returning id`;
  await db`
    insert into projects (workspace_id, client_id, name, color, billable_by_default) values
      (${ws}, ${client!.id}, 'Website redesign', '#16a34a', true),
      (${ws}, null, 'Internal admin', '#ea580c', false)`;
  await db`insert into tags (workspace_id, name) values (${ws}, 'Urgent'), (${ws}, 'Design')`;
}

async function savedTags(db: postgres.Sql, workspace: Workspace): Promise<string[]> {
  const rows = await db<{ name: string }[]>`
    select t.name from time_entry_tags l join tags t on t.id = l.tag_id where l.workspace_id = ${workspace.id} order by t.name`;
  return rows.map((r) => r.name);
}

/** A timer stopped inside its first second is discarded, so wait until it has run a little. */
const ranAWhile = (bar: Locator) => expect(bar.getByTestId("timer-elapsed")).not.toHaveText(/^0:00:0[01]$/);

test("with the keyboard only, a running timer gets a project and a tag, and the stopped entry keeps them", async ({ page, db, workspace }) => {
  await seedCatalog(db, workspace);
  await page.goto("/tracker");
  const bar = page.getByTestId("timer-bar");
  await bar.getByLabel("Description").fill("Homepage hero");
  await bar.getByRole("button", { name: "Start" }).click();
  await expect(bar.getByRole("button", { name: /^Stop/ })).toBeEnabled();

  await bar.getByTestId("project-picker").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("combobox", { name: "Search projects" })).toBeFocused();
  await page.keyboard.type("north");
  await expect(page.getByRole("option")).toHaveText([/Website redesign/, /Create project/]);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("Enter");
  await expect(bar.getByTestId("project-picker")).toContainText("Website redesign");
  await expect(bar.getByTestId("project-picker")).toContainText("Northwind");
  await expect(bar.getByRole("button", { name: "Billable" })).toHaveAttribute("aria-pressed", "true");

  await expect(bar.getByTestId("project-picker")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(bar.getByTestId("tag-picker")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("combobox", { name: "Search tags" })).toBeFocused();
  await page.keyboard.type("urg");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("option", { name: "Urgent", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  await expect(bar.getByTestId("tag-picker")).toHaveAccessibleName(/Tags: Urgent/);
  await expect.poll(() => savedTags(db, workspace)).toEqual(["Urgent"]);

  await page.reload();
  await expect(bar.getByTestId("project-picker")).toContainText("Website redesign");
  await expect(bar.getByTestId("tag-picker")).toHaveAccessibleName(/Tags: Urgent/);
  await expect(bar.getByRole("button", { name: "Billable" })).toHaveAttribute("aria-pressed", "true");

  await ranAWhile(bar);
  await bar.getByRole("button", { name: /^Stop/ }).click();
  const row = page.getByTestId("entry-row").first();
  await expect(row).toContainText("Homepage hero");
  await expect(row.getByTestId("project-picker")).toContainText("Website redesign");
  await expect(row.getByTestId("project-picker")).toContainText("· Northwind");
  await expect(row.getByTestId("project-dot")).toHaveAttribute("data-color", "#16a34a");
  await expect(row.getByTestId("tag-chip")).toHaveText("Urgent");
  await expect(row.getByLabel("Billable")).toHaveText("$");
});

test("an owner creates a project and a tag from the pickers and starts the timer with them", async ({ page }) => {
  await page.goto("/tracker");
  const bar = page.getByTestId("timer-bar");

  await bar.getByTestId("project-picker").click();
  await page.getByRole("combobox", { name: "Search projects" }).fill("Brand sprint");
  await expect(page.getByRole("option", { name: /Create project/ })).toContainText("Brand sprint");
  await page.keyboard.press("Enter");
  await expect(bar.getByTestId("project-picker")).toContainText("Brand sprint");
  await expect(bar.getByRole("button", { name: "Billable" })).toHaveAttribute("aria-pressed", "true");

  await bar.getByTestId("tag-picker").click();
  await page.getByRole("combobox", { name: "Search tags" }).fill("kickoff");
  await page.getByRole("option", { name: /Create tag/ }).click();
  await expect(page.getByRole("option", { name: "kickoff", exact: true })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");

  await bar.getByRole("button", { name: "Start" }).click();
  await expect(bar.getByRole("button", { name: /^Stop/ })).toBeEnabled();
  await page.reload();
  await expect(bar.getByTestId("project-picker")).toContainText("Brand sprint");
  await expect(bar.getByTestId("tag-picker")).toHaveAccessibleName(/Tags: kickoff/);
  await bar.getByTestId("project-picker").click();
  await expect(page.getByRole("option", { name: "Brand sprint", exact: true })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("option", { name: "No client", exact: true })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await ranAWhile(bar);
  await bar.getByRole("button", { name: /^Stop/ }).click();
  await expect(page.getByTestId("entry-row").first().getByTestId("tag-chip")).toHaveText("kickoff");
});

test("changing a project on an entry row saves at once, survives a reload and turns $ on for a billable project", async ({ page, db, workspace }) => {
  await seedCatalog(db, workspace);
  await db`
    insert into time_entries (workspace_id, user_id, description, billable, started_at, ended_at, duration_seconds)
    values (${workspace.id}, ${workspace.userId}, 'Invoice run', false, now() - interval '2 hours', now() - interval '1 hour', 3600)`;
  await page.goto("/tracker");
  const row = page.getByTestId("entry-row").first();
  await expect(row.getByLabel("Billable")).toHaveAttribute("aria-pressed", "false");

  await row.getByTestId("project-picker").click();
  await page.getByRole("option", { name: "Website redesign", exact: true }).click();
  await expect(row.getByTestId("project-picker")).toContainText("Website redesign");
  await expect(row.getByLabel("Billable")).toHaveText("$");

  await row.getByTestId("tag-picker").click();
  await page.getByRole("option", { name: "Design", exact: true }).click();
  await page.getByRole("option", { name: "Urgent", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(row.getByTestId("tag-chip")).toHaveText(["Design", "Urgent"]);
  await expect.poll(() => savedTags(db, workspace)).toEqual(["Design", "Urgent"]);

  await page.reload();
  const saved = page.getByTestId("entry-row").first();
  await expect(saved.getByTestId("project-picker")).toContainText("Website redesign");
  await expect(saved.getByTestId("project-picker")).toContainText("· Northwind");
  await expect(saved.getByTestId("tag-chip")).toHaveText(["Design", "Urgent"]);
  await expect(saved.getByLabel("Billable")).toHaveText("$");

  await saved.getByTestId("project-picker").click();
  await page.getByRole("option", { name: "No project", exact: true }).click();
  await expect.poll(async () => (await db`select project_id from time_entries where workspace_id = ${workspace.id}`)[0]?.project_id).toBeNull();
  await page.reload();
  await expect(page.getByTestId("entry-row").first().getByTestId("project-dot")).toHaveCount(0);
});

test("manual mode takes a project and tag too", async ({ page, db, workspace }) => {
  await seedCatalog(db, workspace);
  await page.goto("/tracker");
  await page.getByRole("button", { name: "Manual mode" }).click();
  const bar = page.getByTestId("timer-bar");
  await bar.getByLabel("Description").fill("Late invoice");
  await bar.getByTestId("project-picker").click();
  await page.getByRole("option", { name: "Internal admin", exact: true }).click();
  await bar.getByTestId("tag-picker").click();
  await page.getByRole("option", { name: "Design", exact: true }).click();
  await page.keyboard.press("Escape");
  const yesterday = addDays(localDate(new Date(), Intl.DateTimeFormat().resolvedOptions().timeZone), -1);
  await bar.getByLabel("Date").fill(yesterday);
  await bar.getByLabel("Start time").fill("09:00");
  await bar.getByLabel("End time").fill("10:30");
  await bar.getByRole("button", { name: "Add" }).click();
  const row = page.getByTestId("entry-row").filter({ hasText: "Late invoice" });
  await expect(row.getByTestId("project-picker")).toContainText("Internal admin");
  await expect(row.getByTestId("tag-chip")).toHaveText("Design");
});
