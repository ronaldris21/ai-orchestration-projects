import { expect, test, type Page } from "@playwright/test";

const PASSWORD = "e2e-password-123";

function unique(label: string) {
  return `${label}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

/** Signs up a new owner with a fresh workspace; the session cookie stays on the page's context. */
async function signUpOwner(page: Page) {
  const email = `${unique("owner")}@example.test`;
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("Olivia Owner");
  await page.getByLabel("Email", { exact: true }).fill(email);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Workspace name").fill(unique("Studio"));
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/tracker$/);
}

test.describe("Clients page", () => {
  test("an admin adds a client, renames it, archives it and finds it under Archived", async ({ page }) => {
    await signUpOwner(page);
    await page.goto("/clients");
    await expect(page.getByRole("heading", { level: 1, name: "Clients" })).toBeVisible();
    await expect(page.getByTestId("clients-empty")).toContainText("No clients yet");

    // Add
    await page.getByLabel("New client name").fill("Acme Corp");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    const rows = page.getByTestId("client-row");
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Acme Corp");
    await expect(page.getByLabel("New client name")).toHaveValue("");

    // A duplicate name, differing only by case, shows an inline error instead of a 500
    await page.getByLabel("New client name").fill("ACME corp");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.locator("#add-client-error")).toHaveText('A client named "ACME corp" already exists');
    await expect(rows).toHaveCount(1);

    // Rename in place
    await page.getByRole("button", { name: "Rename Acme Corp" }).click();
    const nameInput = page.getByLabel("Client name", { exact: true });
    await nameInput.fill("Acme Industries");
    await nameInput.press("Enter");
    await expect(rows.first()).toContainText("Acme Industries");

    // Search
    await page.getByLabel("Search clients").fill("zzz");
    await expect(page.getByTestId("clients-empty")).toContainText('No clients match "zzz"');
    await page.getByLabel("Search clients").fill("");
    await expect(rows).toHaveCount(1);

    // Archive: gone from the active list, present under Archived
    await page.getByRole("button", { name: "More actions for Acme Industries" }).click();
    await page.getByRole("menuitem", { name: "Archive" }).click();
    await expect(page.getByTestId("clients-empty")).toBeVisible();
    await page.getByLabel("Filter clients by status").selectOption("archived");
    await expect(page).toHaveURL(/status=archived/);
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("Acme Industries");

    // Restore brings it back to the active list
    await page.getByRole("button", { name: "More actions for Acme Industries" }).click();
    await page.getByRole("menuitem", { name: "Restore" }).click();
    await expect(page.getByTestId("clients-empty")).toContainText("No archived clients");
    await page.getByLabel("Filter clients by status").selectOption("active");
    await expect(rows.first()).toContainText("Acme Industries");
  });

  test("changing the status filter right after typing a search keeps both (CLK-37)", async ({ page }) => {
    await signUpOwner(page);
    await page.goto("/clients");
    for (const name of ["Acme Active", "Acme Old", "Zeta Old"]) {
      await page.getByLabel("New client name").fill(name);
      await page.getByRole("button", { name: "Add", exact: true }).click();
      await expect(page.getByTestId("client-row").filter({ hasText: name })).toBeVisible();
    }
    for (const name of ["Acme Old", "Zeta Old"]) {
      await page.getByRole("button", { name: `More actions for ${name}` }).click();
      await page.getByRole("menuitem", { name: "Archive" }).click();
      await expect(page.getByTestId("client-row").filter({ hasText: name })).toHaveCount(0);
    }

    // Switch the filter while the 250 ms search debounce is still pending.
    await page.getByLabel("Search clients").fill("acme");
    await page.getByLabel("Filter clients by status").selectOption("archived");
    await page.waitForTimeout(500);

    await expect(page).toHaveURL(/[?&]status=archived(&|$)/);
    await expect(page).toHaveURL(/[?&]q=acme(&|$)/);
    await expect(page.getByLabel("Filter clients by status")).toHaveValue("archived");
    await expect(page.getByTestId("client-row")).toHaveText(["Acme Old"]);
  });

  test("a member sees the list read-only, with no add, rename or archive controls", async ({ page, browser }) => {
    await signUpOwner(page);
    await page.goto("/clients");
    await page.getByLabel("New client name").fill("Visible Client");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByTestId("client-row")).toHaveCount(1);

    // Invite a member through the Team page and accept from a fresh browser context.
    const memberEmail = `${unique("member")}@example.test`;
    await page.goto("/team");
    await page.getByLabel("Add new member").fill(memberEmail);
    await page.getByLabel("Role", { exact: true }).selectOption("member");
    await page.getByRole("button", { name: "Invite" }).click();
    const link = (await page.getByTestId("invite-link").textContent())?.trim();
    expect(link).toMatch(/\/invite\//);
    const token = link!.split("/invite/")[1]!;

    const memberContext = await browser.newContext();
    const member = await memberContext.newPage();
    await member.goto(`/signup?invite=${encodeURIComponent(token)}`);
    await member.getByLabel("Your name").fill("Max Member");
    await member.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await member.getByRole("button", { name: "Create account" }).click();
    await expect(member).toHaveURL(/\/invite\//);
    await member.getByRole("button", { name: "Accept invite" }).click();
    await expect(member).not.toHaveURL(/\/invite\//);

    await member.goto("/clients");
    await expect(member.getByTestId("client-row")).toContainText("Visible Client");
    await expect(member.getByText("Only workspace owners and admins can add or change clients.")).toBeVisible();
    await expect(member.getByLabel("New client name")).toHaveCount(0);
    await expect(member.getByRole("button", { name: "Add", exact: true })).toHaveCount(0);
    await expect(member.getByRole("button", { name: /^Rename / })).toHaveCount(0);
    await expect(member.getByRole("button", { name: /^More actions for / })).toHaveCount(0);
    await memberContext.close();
  });
});
