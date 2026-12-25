import type postgres from "postgres";
import { expect, SIGNED_OUT, test, type Workspace } from "./fixtures/account";
import { seedRows } from "./fixtures/list-rows";
import { PASSWORD, uniqueEmail } from "./helpers";

test("an admin creates a project for a new client inline, edits its color, archives it and finds it under Archived", async ({ page }) => {
  await page.goto("/projects");
  await expect(page.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
  await expect(page.getByTestId("projects-empty")).toContainText("No projects yet");

  // Create from the empty state, with a client created inline.
  await page.getByRole("button", { name: "Create your first project" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Create new project" })).toBeVisible();
  await expect(dialog.getByLabel("Billable by default")).toBeChecked();

  // Validation: an empty name is refused in the dialog.
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(dialog.getByTestId("project-form-error")).toHaveText("Project name is required");

  await dialog.getByLabel("Project name").fill("Website redesign");
  await dialog.getByLabel("Client", { exact: true }).selectOption({ label: "+ Create client" });
  await dialog.getByLabel("New client name").fill("Northwind");
  await dialog.getByRole("button", { name: "Add client" }).click();
  await expect(dialog.getByLabel("Client", { exact: true })).toHaveValue(/^[0-9a-f-]{36}$/);
  await dialog.getByRole("radio", { name: "Green" }).click();
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(dialog).toBeHidden();
  // The empty state's button is gone with it: focus goes to the toolbar's Create.
  await expect(page.getByRole("button", { name: "Create project" })).toBeFocused();

  const row = page.getByTestId("project-row").filter({ hasText: "Website redesign" });
  await expect(row).toContainText("Northwind");
  await expect(row).toContainText("Billable");
  await expect(row.getByTestId("project-color")).toHaveAttribute("data-color", "#16a34a");

  // Edit: the dialog opens prefilled; change the color.
  await row.getByRole("button", { name: "Edit Website redesign" }).click();
  await expect(dialog.getByLabel("Project name")).toHaveValue("Website redesign");
  await expect(dialog.getByRole("radio", { name: "Green" })).toHaveAttribute("aria-checked", "true");
  await dialog.getByRole("radio", { name: "Purple" }).click();
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog).toBeHidden();
  await expect(row.getByTestId("project-color")).toHaveAttribute("data-color", "#9333ea");
  await expect(row).toContainText("Northwind");

  // Search filters as you type.
  await page.getByLabel("Search projects").fill("nothing-like-this");
  await expect(page.getByTestId("projects-empty")).toContainText("No projects match");
  await page.getByLabel("Search projects").fill("web");
  await expect(row).toBeVisible();
  await page.getByLabel("Search projects").fill("");

  // Archive, then find it under Archived and restore it.
  await row.getByRole("button", { name: "More actions for Website redesign" }).click();
  await page.getByRole("menuitem", { name: "Archive" }).click();
  await expect(page.getByTestId("project-row")).toHaveCount(0);
  await page.getByLabel("Filter projects by status").selectOption("archived");
  await expect(row).toBeVisible();
  await row.getByRole("button", { name: "More actions for Website redesign" }).click();
  await page.getByRole("menuitem", { name: "Restore" }).click();
  await expect(page.getByTestId("projects-empty")).toContainText("No archived projects");
  await page.getByLabel("Filter projects by status").selectOption("active");
  await expect(row).toBeVisible();
});

test("a member sees projects read-only, with no Create button", async ({ page, browser }) => {
  await page.goto("/projects");
  // An empty workspace offers one Create, in the empty state, and nothing to search. The empty state is waited for
  // first: the loading skeleton has no search field either.
  const first = page.getByRole("button", { name: "Create your first project" });
  await expect(first).toBeVisible();
  await expect(page.getByLabel("Search projects")).toHaveCount(0);
  await first.click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Project name").fill("Internal");
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(dialog).toBeHidden();

  const memberEmail = uniqueEmail("mia");
  await page.goto("/team");
  await page.getByRole("button", { name: "Invite", exact: true }).click();
  await page.getByLabel("Add new member").fill(memberEmail);
  await page.getByRole("button", { name: "Create invite" }).click();
  const link = (await page.getByTestId("invite-link").textContent())?.trim() ?? "";

  const memberContext = await browser.newContext(SIGNED_OUT);
  const member = await memberContext.newPage();
  await member.goto(link);
  await member.getByRole("link", { name: "Create an account to join" }).click();
  await member.getByLabel("Your name").fill("Mia Member");
  await member.getByLabel("Password").fill(PASSWORD);
  await member.getByRole("button", { name: "Create account" }).click();
  await member.getByRole("button", { name: "Accept invite" }).click();
  await expect(member).toHaveURL(/\/tracker$/);

  await member.goto("/projects");
  await expect(member.getByTestId("project-row")).toContainText("Internal");
  await expect(member.getByRole("button", { name: /Create/ })).toHaveCount(0);
  await expect(member.getByRole("button", { name: /Edit|More actions/ })).toHaveCount(0);
  await memberContext.close();
});

async function seedProjects(db: postgres.Sql, workspace: Workspace, ...names: string[]) {
  for (const name of names) await db`insert into projects (workspace_id, name, color) values (${workspace.id}, ${name}, '#2563eb')`;
}

test("archiving under All never pulls focus from where the person went next (CLK-242 B02)", async ({ page, db, workspace }) => {
  await seedProjects(db, workspace, "Alpha audit", "Beta build");
  await page.goto("/projects?status=all");
  const rows = page.getByTestId("project-row");
  await page.getByRole("button", { name: "More actions for Alpha audit" }).click();
  await page.getByRole("menuitem", { name: "Archive" }).click();
  await expect(rows.filter({ hasText: "Alpha audit" })).toContainText("Archived");

  const search = page.getByLabel("Search projects");
  await search.click();
  await page.keyboard.type("Bet");
  // Only now does the archived row leave the list. Typing goes on in whatever has focus.
  await expect(rows).toHaveCount(1);
  await page.keyboard.type("a");
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("Beta");
});

test("a phone shows the page's title with its count", async ({ page, db, workspace }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await seedProjects(db, workspace, "Alpha audit", "Beta build");
  await page.goto("/projects");
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toHaveText("Projects · 2");
  // A title only for screen readers is a 1px box, which still counts as visible.
  expect((await title.boundingBox())!.height).toBeGreaterThan(20);
});

test("project names stay readable at every width, and one control sorts (CLK-242 B23)", async ({ page, db, workspace }) => {
  await seedProjects(db, workspace, "Quarterly statutory audit for the northern region", "Beta build");
  await page.goto("/projects");
  const name = page.getByTestId("project-row").first().getByRole("cell").first();
  const headerSort = page.getByRole("columnheader").getByRole("button", { name: "Name" });
  const selectSort = page.getByLabel("Sort projects");
  for (let width = 560; width <= 1200; width += 20) {
    await page.setViewportSize({ width, height: 900 });
    expect((await name.boundingBox())!.width, `name column at ${width}px`).toBeGreaterThanOrEqual(160);
    expect(await headerSort.isVisible(), `column headers or the sort select at ${width}px`).not.toBe(await selectSort.isVisible());
  }
});

test("an archive or a create that gets no answer says so where it was asked, and keeps what was typed", async ({ page, db, workspace }) => {
  await seedProjects(db, workspace, "Alpha audit");
  await page.goto("/projects");
  const row = page.getByTestId("project-row");
  await expect(row).toBeVisible();

  await page.context().setOffline(true);
  await page.getByRole("button", { name: "More actions for Alpha audit" }).click();
  await page.getByRole("menuitem", { name: "Archive" }).click();
  await expect(row).toContainText("Couldn't confirm that Alpha audit was archived");

  await page.getByRole("button", { name: "Create project" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Project name").fill("Beta build");
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(dialog.getByTestId("project-form-error")).toContainText("Couldn't confirm that Beta build was created");
  await expect(dialog.getByLabel("Project name")).toHaveValue("Beta build");
  await page.context().setOffline(false);
});

// Pages of 50 (CLK-409). The URL holds the page, search and filters.

test("projects turn pages, keep their state in the URL, and Back returns", async ({ page, db, workspace }) => {
  await seedRows(db, workspace, "projects", 120);
  await page.goto("/projects");
  const rows = page.getByTestId("project-row");
  const pager = page.getByRole("navigation", { name: "Pages" });
  const search = page.getByLabel("Search projects");
  await expect(pager).toContainText("Showing 1–50 of 120");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Projects · 120");

  // By keyboard: focus stays on the pager, so the next page is one more Enter.
  await pager.getByRole("link", { name: "Next" }).focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/projects\?page=2$/);
  await expect(pager).toContainText("Showing 51–100 of 120");
  await expect(rows.first()).toContainText("Project 0051");
  await expect(pager.getByRole("link", { name: "Next" })).toBeFocused();

  const copy = await page.context().newPage();
  await copy.goto(page.url());
  await expect(copy.getByTestId("project-row").first()).toContainText("Project 0051");
  await copy.close();

  // A row of another page is found, from page 1 of the matches.
  await search.fill("Project 0117");
  await expect(rows).toHaveText([/Project 0117/]);
  await expect(page).toHaveURL(/\/projects\?q=Project\+0117$/);
  await expect(pager).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/projects\?page=2$/);
  await expect(pager).toContainText("Showing 51–100 of 120");
  await expect(search).toHaveValue("");

  // A new filter or order starts again at page 1.
  await page.getByRole("columnheader").getByRole("button", { name: "Name" }).click();
  await expect(page).toHaveURL(/\/projects\?sort=name&dir=desc$/);
  await expect(rows.first()).toContainText("Project 0120");
});

test("a page number past the end ends on the last page's address, and one that is no number on page 1", async ({ page, db, workspace }) => {
  await seedRows(db, workspace, "projects", 120);
  const pager = page.getByRole("navigation", { name: "Pages" });
  await page.goto("/projects?page=99");
  await expect(page).toHaveURL(/\/projects\?page=3$/);
  await expect(pager).toContainText("Showing 101–120 of 120");
  await expect(pager.getByRole("link", { name: "Next" })).toHaveAttribute("aria-disabled", "true");
  await page.goto("/projects?page=abc");
  await expect(pager).toContainText("Showing 1–50 of 120");
});

test("archiving the last row of a page shows the page before, with focus on a row", async ({ page, db, workspace }) => {
  await seedRows(db, workspace, "projects", 51);
  await page.goto("/projects?page=2");
  await page.getByRole("button", { name: "More actions for Project 0051" }).click();
  await page.getByRole("menuitem", { name: "Archive" }).click();
  await expect(page.getByTestId("project-row")).toHaveCount(50);
  await expect(page).toHaveURL(/\/projects$/);
  await expect(page.getByRole("navigation", { name: "Pages" })).toHaveCount(0);
  const beside = page.getByRole("button", { name: "More actions for Project 0050" });
  await expect(beside).toBeFocused();
  await expect(beside).toBeInViewport();
});

test("Back after archiving a search result returns to the page the search left", async ({ page, db, workspace }) => {
  await seedRows(db, workspace, "projects", 120);
  await page.goto("/projects?page=2");
  await page.getByLabel("Search projects").fill("Project 0007");
  await expect(page.getByTestId("project-row")).toHaveText([/Project 0007/]);
  await page.getByRole("button", { name: "More actions for Project 0007" }).click();
  await page.getByRole("menuitem", { name: "Archive" }).click();
  await expect(page.getByTestId("project-row")).toHaveCount(0);
  // The archive emptied the router's cache, so page 2 is asked for again while the search is still on screen.
  await page.goBack();
  await expect(page.getByRole("navigation", { name: "Pages" })).toContainText("Showing 51–100 of 119");
  await expect(page).toHaveURL(/\/projects\?page=2$/);
});

test("a refused archive keeps the row, the page and the search", async ({ page, db, workspace, account }) => {
  await seedRows(db, workspace, "projects", 51);
  await page.goto("/projects?q=Project&page=2");
  const rows = page.getByTestId("project-row");
  await expect(rows).toHaveCount(1);
  // Demoted after the page was drawn: the server refuses the press.
  await db`update workspace_members set role = 'member' where workspace_id = ${workspace.id} and user_id = ${account.userId}`;
  await page.getByRole("button", { name: "More actions for Project 0051" }).click();
  await page.getByRole("menuitem", { name: "Archive" }).click();
  await expect(rows).toContainText(/Only workspace owners and admins/);
  await expect(page).toHaveURL(/\/projects\?q=Project&page=2$/);
  await expect(page.getByLabel("Search projects")).toHaveValue("Project");
});

test("the phone pager has two arrows a finger can hit around the page number", async ({ page, db, workspace }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await seedRows(db, workspace, "projects", 120);
  await page.goto("/projects?page=2");
  const pager = page.getByRole("navigation", { name: "Pages" });
  await expect(pager).toContainText("Page 2 of 3");
  for (const name of ["Previous", "Next"]) {
    const box = (await pager.getByRole("link", { name }).boundingBox())!;
    expect(Math.min(box.width, box.height), name).toBeGreaterThanOrEqual(44);
  }
});

for (const width of [1440, 375]) {
  test(`search finds one of 1,200 projects at ${width}px`, async ({ page, db, workspace }) => {
    await page.setViewportSize({ width, height: 812 });
    await seedRows(db, workspace, "projects", 1200);
    await page.goto("/projects");
    await expect(page.getByRole("navigation", { name: "Pages" })).toContainText("of 1,200");
    await page.getByLabel("Search projects").fill("Project 1150");
    await expect(page.getByTestId("project-row")).toHaveText([/Project 1150/]);
  });
}

test("the longest names beside the shortest fit a phone", async ({ page, db, workspace }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  const [client] = await db<{ id: string }[]>`insert into clients (workspace_id, name) values (${workspace.id}, ${"C".repeat(100)}) returning id`;
  await db`insert into projects (workspace_id, client_id, name, color) values (${workspace.id}, ${client!.id}, ${"P".repeat(100)}, '#2563eb'), (${workspace.id}, null, 'A', '#2563eb')`;
  for (const path of ["/projects", "/clients"]) {
    await page.goto(path);
    await expect(page.getByRole("button", { name: /More actions/ }).last()).toBeInViewport();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(375);
  }
});

test("tracked time leaves a running timer out", async ({ page, db, workspace, account }) => {
  await seedRows(db, workspace, "projects", 1);
  const [project] = await db<{ id: string }[]>`select id from projects where workspace_id = ${workspace.id}`;
  await db`insert into time_entries (workspace_id, user_id, project_id, started_at, ended_at, duration_seconds)
           values (${workspace.id}, ${account.userId}, ${project!.id}, now() - interval '3 hours', now() - interval '2 hours', 3600),
                  (${workspace.id}, ${account.userId}, ${project!.id}, now() - interval '1 hour', null, null)`;
  await page.goto("/projects");
  await expect(page.getByTestId("project-tracked")).toHaveText("1:00:00");
});

test("a project that sorts onto another page is announced with a way to it", async ({ page, db, workspace }) => {
  await seedRows(db, workspace, "projects", 50);
  await page.goto("/projects");
  await page.getByRole("button", { name: "Create project" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Project name").fill("Zebra");
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Added Zebra." })).toBeVisible();
  await page.getByRole("link", { name: "Show it" }).click();
  await expect(page).toHaveURL(/\/projects\?q=Zebra$/);
  await expect(page.getByTestId("project-row")).toHaveText([/Zebra/]);
  await expect(page.getByLabel("Search projects")).toHaveValue("Zebra");
  await expect(page.getByRole("button", { name: "More actions for Zebra" })).toBeFocused();
});
