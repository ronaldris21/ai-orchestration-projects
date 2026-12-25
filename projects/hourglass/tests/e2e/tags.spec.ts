import { expect, test } from "./fixtures/account";
import { seedRows } from "./fixtures/list-rows";

test("add a tag, rename it, archive it and find it under Archived", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "desktop layout");
  // The fixture gives this test a brand-new workspace, so the page starts with no tags.
  await page.goto("/tags");
  await expect(page.getByRole("heading", { level: 1, name: "Tags" })).toBeVisible();
  await expect(page.getByTestId("tags-empty")).toContainText("No tags yet");

  const add = page.getByLabel("New tag name");
  const rows = page.getByTestId("tag-row");

  // Add "meeting".
  await add.fill("  meeting ");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("meeting");
  await expect(add).toHaveValue("");

  // A duplicate (ignoring case) shows an inline error and adds nothing.
  await add.fill("MEETING");
  await add.press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: "already exists" })).toHaveText('A tag named "MEETING" already exists');
  await expect(rows).toHaveCount(1);
  await add.fill("");

  // Rename it to "meetings" in place.
  await page.getByRole("button", { name: "Rename meeting" }).click();
  const nameInput = rows.first().getByLabel("Tag name");
  await nameInput.fill("meetings");
  await nameInput.press("Enter");
  await expect(rows.first()).toHaveText(/^meetings$/);

  // Search narrows the list.
  await page.getByLabel("Search tags").fill("zzz");
  await expect(page.getByTestId("tags-empty")).toContainText('No tags match "zzz"');
  await page.getByLabel("Search tags").fill("");
  await expect(rows).toHaveCount(1);

  // Archive it: it leaves the active list...
  await page.getByRole("button", { name: "More actions for meetings" }).click();
  await page.getByRole("menuitem", { name: "Archive" }).click();
  await expect(page.getByTestId("tags-empty")).toBeVisible();

  // ...and shows up under Archived, where it can be restored.
  await page.getByLabel("Filter tags by status").selectOption("archived");
  await expect(page).toHaveURL(/status=archived/);
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("meetings");
  await page.getByRole("button", { name: "More actions for meetings" }).click();
  await page.getByRole("menuitem", { name: "Restore" }).click();
  await expect(page.getByTestId("tags-empty")).toContainText("No archived tags");

  await page.getByLabel("Filter tags by status").selectOption("active");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("meetings");
});

test("50 tags are one page, with no pager", async ({ page, db, workspace }) => {
  await seedRows(db, workspace, "tags", 50);
  await page.goto("/tags");
  await expect(page.getByTestId("tag-row")).toHaveCount(50);
  await expect(page.getByRole("navigation", { name: "Pages" })).toHaveCount(0);
});

test("archiving the last row of a page twice in a row ends on the page before, with focus on a row", async ({ page, db, workspace }) => {
  await seedRows(db, workspace, "tags", 52);
  await page.goto("/tags?page=2");
  const archive = async (name: string) => {
    await page.getByRole("button", { name: `More actions for ${name}` }).click();
    await page.getByRole("menuitem", { name: "Archive" }).click();
  };
  await archive("Tag 0052");
  await expect(page.getByRole("button", { name: "More actions for Tag 0051" })).toBeFocused();
  await expect(page).toHaveURL(/\/tags\?page=2$/);
  await archive("Tag 0051");
  await expect(page.getByTestId("tag-row")).toHaveCount(50);
  await expect(page).toHaveURL(/\/tags$/);
  await expect(page.getByRole("button", { name: "More actions for Tag 0050" })).toBeFocused();
});

test("a tag that sorts onto another page is announced with a way to it", async ({ page, db, workspace }) => {
  await seedRows(db, workspace, "tags", 50);
  await page.goto("/tags");
  await page.getByLabel("New tag name").fill("Zebra");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Added Zebra." })).toBeVisible();
  await page.getByRole("link", { name: "Show it" }).click();
  await expect(page.getByTestId("tag-row")).toHaveText([/Zebra/]);
  await expect(page.getByLabel("Search tags")).toHaveValue("Zebra");
  await expect(page.getByRole("button", { name: "More actions for Zebra" })).toBeFocused();
});

test("Show it puts focus on the tag's row for a member, who has no actions on it", async ({ page, db, workspace, account }) => {
  await seedRows(db, workspace, "tags", 50);
  await db`update workspace_members set role = 'member' where workspace_id = ${workspace.id} and user_id = ${account.userId}`;
  await page.goto("/tags");
  await page.getByLabel("New tag name").fill("Zebra");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("link", { name: "Show it" }).click();
  await expect(page.getByTestId("tag-row")).toHaveText([/Zebra/]);
  await expect(page.getByTestId("tag-row")).toBeFocused();
});

test("a member gets pages and search, and no row actions on any list", async ({ page, db, workspace, account }) => {
  for (const table of ["clients", "projects", "tags"] as const) await seedRows(db, workspace, table, 51);
  await db`update workspace_members set role = 'member' where workspace_id = ${workspace.id} and user_id = ${account.userId}`;
  for (const path of ["/clients", "/projects", "/tags"]) {
    await page.goto(`${path}?page=2`);
    await expect(page.getByRole("navigation", { name: "Pages" })).toContainText("Showing 51–51 of 51");
    await expect(page.getByRole("button", { name: /More actions|Rename|^Edit|^Create/ })).toHaveCount(0);
  }
  await expect(page.getByLabel("Search tags")).toBeVisible();
});
