import { expect, test } from "@playwright/test";
import { PASSWORD, signUp, uniqueEmail } from "./helpers";

test("an admin creates a project for a new client inline, edits its color, archives it and finds it under Archived", async ({ page }) => {
  await signUp(page, { name: "Olga Owner", workspace: "Olga Agency" });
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
  await signUp(page, { name: "Olga Owner", workspace: "Read Only Co" });
  await page.goto("/projects");
  await page.getByRole("button", { name: "Create project" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Project name").fill("Internal");
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(dialog).toBeHidden();

  const memberEmail = uniqueEmail("mia");
  await page.goto("/team");
  await page.getByLabel("Add new member").fill(memberEmail);
  await page.getByRole("button", { name: "Invite" }).click();
  const link = (await page.getByTestId("invite-link").textContent())?.trim() ?? "";

  const memberContext = await browser.newContext();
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
