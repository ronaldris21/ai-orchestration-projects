import { expect, test } from "@playwright/test";
import { signUp } from "./helpers";

test("add a tag, rename it, archive it and find it under Archived", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "desktop layout");
  // A fresh owner with a brand-new workspace, so the page starts with no tags.
  await signUp(page, { name: "Tag Tester", workspace: "Tags Workspace" });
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
