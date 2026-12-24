import { expect, SIGNED_OUT, test } from "./fixtures/account";

const PASSWORD = "e2e-password-123";

function unique(label: string) {
  return `${label}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

test.describe("Clients page", () => {
  test("an admin adds a client, renames it, archives it and finds it under Archived", async ({ page }) => {
    await page.goto("/tracker");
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

  test("archiving a client with active projects asks first, archives both, and Undo brings both back (CLK-154)", async ({ page, db, workspace }) => {
    const [globex] = await db<{ id: string }[]>`insert into clients (workspace_id, name) values (${workspace.id}, 'Globex') returning id`;
    await db`
      insert into projects (workspace_id, client_id, name, color) values
        (${workspace.id}, ${globex!.id}, 'Quarterly report', '#16a34a'),
        (${workspace.id}, ${globex!.id}, 'Website', '#2563eb')`;
    const state = async () => {
      const [c] = await db<{ archived: boolean }[]>`select archived_at is not null as archived from clients where id = ${globex!.id}`;
      const p = await db<{ archived: boolean }[]>`select archived_at is not null as archived from projects where client_id = ${globex!.id}`;
      return { client: c!.archived, projects: p.map((x) => x.archived) };
    };

    await page.goto("/clients");
    await page.getByRole("button", { name: "More actions for Globex" }).click();
    await page.getByRole("menuitem", { name: "Archive" }).click();

    const dialog = page.getByRole("dialog", { name: 'Archive "Globex"?' });
    await expect(dialog).toContainText("Globex has 2 active projects");
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();

    // Cancel changes nothing
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("client-row")).toHaveCount(1);
    expect(await state()).toEqual({ client: false, projects: [false, false] });

    // Confirm archives the client and both projects
    await page.getByRole("button", { name: "More actions for Globex" }).click();
    await page.getByRole("menuitem", { name: "Archive" }).click();
    await dialog.getByRole("button", { name: "Archive client and projects" }).click();
    await expect(page.getByTestId("clients-empty")).toBeVisible();
    const toast = page.getByTestId("client-toast");
    await expect(toast).toContainText("Archived Globex and 2 projects.");
    expect(await state()).toEqual({ client: true, projects: [true, true] });

    // Undo restores exactly what that action archived
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("client-row")).toContainText("Globex");
    await expect(toast).toContainText("Restored Globex and its 2 projects.");
    expect(await state()).toEqual({ client: false, projects: [false, false] });
  });

  test("a project added after the page was drawn makes the archive ask again with the new count (CLK-156)", async ({ page, db, workspace }) => {
    const [globex] = await db<{ id: string }[]>`insert into clients (workspace_id, name) values (${workspace.id}, 'Globex') returning id`;
    const addProject = (name: string) =>
      db`insert into projects (workspace_id, client_id, name, color) values (${workspace.id}, ${globex!.id}, ${name}, '#2563eb')`;
    const activeProjects = async () =>
      (await db<{ n: number }[]>`select count(*)::int as n from projects where client_id = ${globex!.id} and archived_at is null`)[0]!.n;

    // Drawn with no projects, so Archive does not ask; the server refuses and the question opens.
    await page.goto("/clients");
    await expect(page.getByTestId("client-row")).toContainText("Globex");
    await addProject("Website");
    await page.getByRole("button", { name: "More actions for Globex" }).click();
    await page.getByRole("menuitem", { name: "Archive" }).click();
    const dialog = page.getByRole("dialog", { name: 'Archive "Globex"?' });
    await expect(dialog).toContainText("Globex has 1 active project.");
    expect(await activeProjects()).toBe(1);

    // Another one arrives while the question is open: confirming shows the new count and archives nothing.
    await addProject("Quarterly report");
    await dialog.getByRole("button", { name: "Archive client and projects" }).click();
    await expect(dialog.getByTestId("archive-client-error")).toContainText('"Globex" now has 2 active projects');
    await expect(dialog).toContainText("Globex has 2 active projects");
    expect(await activeProjects()).toBe(2);

    await dialog.getByRole("button", { name: "Archive client and projects" }).click();
    await expect(dialog).toHaveCount(0);
    const toast = page.getByTestId("client-toast");
    await expect(toast).toContainText("Archived Globex and 2 projects.");
    expect(await activeProjects()).toBe(0);

    // A double click on Undo sends it once, so no refusal replaces the success message.
    let sent = 0;
    page.on("request", (r) => {
      if (r.method() === "POST" && "next-action" in r.headers()) sent += 1;
    });
    await toast.getByRole("button", { name: "Undo" }).dblclick();
    await expect(toast).toContainText("Restored Globex and its 2 projects.");
    expect(sent).toBe(1);
    expect(await activeProjects()).toBe(2);
  });

  test("deleting an archived client asks first; Cancel keeps it and Delete removes it for good", async ({ page, db, workspace }) => {
    await db`insert into clients (workspace_id, name, archived_at) values (${workspace.id}, 'Old Harbor', now())`;
    const count = async () => (await db<{ n: number }[]>`select count(*)::int as n from clients where workspace_id = ${workspace.id}`)[0]!.n;

    await page.goto("/clients?status=archived");
    const more = page.getByRole("button", { name: "More actions for Old Harbor" });
    await more.click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    const dialog = page.getByRole("dialog", { name: 'Delete "Old Harbor" permanently?' });
    await expect(dialog).toContainText("This can't be undone.");
    await expect(dialog.getByRole("button", { name: "Cancel" })).toBeFocused();

    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(more).toBeFocused();
    expect(await count()).toBe(1);

    await more.click();
    await page.getByRole("menuitem", { name: "Delete" }).click();
    await dialog.getByRole("button", { name: "Delete client" }).click();
    await expect(page.getByTestId("clients-empty")).toContainText("No archived clients");
    expect(await count()).toBe(0);
  });

  test("restoring an archived client leaves its projects archived and links to them (CLK-154)", async ({ page, db, workspace }) => {
    const [globex] = await db<{ id: string }[]>`
      insert into clients (workspace_id, name, archived_at) values (${workspace.id}, 'Globex', now()) returning id`;
    await db`
      insert into projects (workspace_id, client_id, name, color, archived_at)
      values (${workspace.id}, ${globex!.id}, 'Quarterly report', '#16a34a', now())`;

    await page.goto("/clients?status=archived");
    await page.getByRole("button", { name: "More actions for Globex" }).click();
    await page.getByRole("menuitem", { name: "Restore" }).click();
    const toast = page.getByTestId("client-toast");
    await expect(toast).toContainText("Globex restored. Its archived projects stay archived.");
    await toast.getByRole("link", { name: "View archived projects" }).click();
    await expect(page).toHaveURL(/\/projects\?status=archived/);
    await expect(page.getByTestId("project-row")).toContainText("Quarterly report");
    const [p] = await db<{ archived: boolean }[]>`select archived_at is not null as archived from projects where client_id = ${globex!.id}`;
    expect(p!.archived).toBe(true);
  });

  test("a client with no active projects archives straight away, with Undo (CLK-154)", async ({ page, db, workspace }) => {
    await db`insert into clients (workspace_id, name) values (${workspace.id}, 'Solo')`;
    await page.goto("/clients");
    await page.getByRole("button", { name: "More actions for Solo" }).click();
    await page.getByRole("menuitem", { name: "Archive" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const toast = page.getByTestId("client-toast");
    await expect(toast).toContainText("Archived Solo.");
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByTestId("client-row")).toContainText("Solo");
  });

  test("changing the status filter right after typing a search keeps both (CLK-37)", async ({ page }) => {
    await page.goto("/tracker");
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
    await page.goto("/tracker");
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

    const memberContext = await browser.newContext(SIGNED_OUT);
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
