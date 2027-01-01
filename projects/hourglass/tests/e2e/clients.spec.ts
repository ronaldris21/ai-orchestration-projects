import type { Locator, Page, Route } from "@playwright/test";
import type postgres from "postgres";
import { expect, SIGNED_OUT, test, type Workspace } from "./fixtures/account";
import { seedRows } from "./fixtures/list-rows";
import { PASSWORD as ACCOUNT_PASSWORD, submitted } from "./helpers";

const PASSWORD = "e2e-password-123";

function unique(label: string) {
  return `${label}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

async function seedClient(db: postgres.Sql, workspace: Workspace, name: string, projects = 0): Promise<string> {
  const [client] = await db<{ id: string }[]>`insert into clients (workspace_id, name) values (${workspace.id}, ${name}) returning id`;
  for (let i = 0; i < projects; i++) {
    await db`insert into projects (workspace_id, client_id, name, color) values (${workspace.id}, ${client!.id}, ${`${name} ${i}`}, '#2563eb')`;
  }
  return client!.id;
}

async function isArchived(db: postgres.Sql, clientId: string): Promise<boolean> {
  const [row] = await db<{ archived: boolean }[]>`select archived_at is not null as archived from clients where id = ${clientId}`;
  return row!.archived;
}

/** A client and its projects as one archive of the client leaves them: all with one stamp. */
async function seedArchivedTogether(db: postgres.Sql, workspace: Workspace, name: string, projects: number): Promise<string> {
  const id = await seedClient(db, workspace, name, projects);
  await db.begin(async (tx) => {
    await tx`update clients set archived_at = now() where id = ${id}`;
    await tx`update projects set archived_at = now() where client_id = ${id}`;
  });
  return id;
}

async function archivedProjects(db: postgres.Sql, clientId: string): Promise<string[]> {
  const rows = await db<{ name: string }[]>`select name from projects where client_id = ${clientId} and archived_at is not null order by name`;
  return rows.map((r) => r.name);
}

/** A project of the named client, archived with it when the client is. Answers the client's id. */
async function addProjectTo(db: postgres.Sql, workspace: Workspace, client: string): Promise<string> {
  const [project] = await db<{ client_id: string }[]>`
    insert into projects (workspace_id, client_id, name, color, archived_at)
    select workspace_id, id, 'Side', '#16a34a', archived_at from clients where workspace_id = ${workspace.id} and name = ${client}
    returning client_id`;
  return project!.client_id;
}

async function restoreFromMenu(page: Page, name: string) {
  await page.getByRole("button", { name: `More actions for ${name}` }).click();
  await page.getByRole("menu", { name: `More actions for ${name}` }).getByRole("menuitem", { name: "Restore" }).click();
}

async function archiveFromMenu(page: Page, name: string) {
  await page.getByRole("button", { name: `More actions for ${name}` }).click();
  // By its menu: the one just used for another row can still be closing.
  await page.getByRole("menu", { name: `More actions for ${name}` }).getByRole("menuitem", { name: "Archive" }).click();
}

async function archiveByKeyboard(page: Page, name: string) {
  await page.getByRole("button", { name: `More actions for ${name}` }).press("Enter");
  await expect(page.getByRole("menuitem", { name: "Archive" })).toBeFocused();
  await page.keyboard.press("Enter");
}

const toastSaying = (page: Page, text: string) => page.getByTestId("client-toast").filter({ hasText: text });
const undoIn = (toast: Locator) => toast.getByRole("button", { name: "Undo" });

async function switchTo(page: Page, name: string) {
  const switcher = page.getByTestId("workspace-switcher");
  await switcher.locator("summary").click();
  await submitted(page, () => switcher.getByRole("menuitem", { name, exact: true }).click());
  await expect(page.getByTestId("workspace-name").first()).toHaveText(name);
}

/** Runs `handle` on every server action the Clients page sends from here on; everything else goes through. */
async function onActions(page: Page, handle: (route: Route) => Promise<unknown>) {
  await page.route("**/clients*", (route) => (route.request().method() === "POST" ? handle(route) : route.fallback()));
}

/** Holds the server actions back until the returned function is called. */
async function holdActions(page: Page): Promise<() => void> {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  await onActions(page, async (route) => {
    await gate;
    await route.continue();
  });
  return release;
}

/** The next server action reaches the server, and its answer is lost on the way back. */
async function loseNextAnswer(page: Page) {
  let lost = false;
  await onActions(page, async (route) => {
    if (lost) return route.continue();
    lost = true;
    await route.fetch();
    await route.abort();
  });
}

const UNDO_UNCONFIRMED = (name: string) => `Couldn't confirm that archiving ${name} was undone: no answer from the server.`;
const SIGNED_OUT_REASON = "you are signed out. Log in in a new tab, then try again.";
const OUTDATED_REASON = "the app was updated after this page was opened. Reload the page.";

/** Uncaught errors and unhandled rejections of the page, collected from now on. */
function pageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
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

  test("restoring a client offers the 2 projects archived with it, and both are active in Projects again (CLK-193)", async ({ page, db, workspace }) => {
    const id = await seedClient(db, workspace, "Harbor Coffee", 2);
    await db`
      insert into projects (workspace_id, client_id, name, color, archived_at)
      values (${workspace.id}, ${id}, 'Dropped earlier', '#16a34a', now())`;
    await page.goto("/clients");
    await archiveFromMenu(page, "Harbor Coffee");
    await page.getByRole("dialog").getByRole("button", { name: "Archive client and projects" }).click();
    await expect(page.getByTestId("client-toast")).toContainText("Archived Harbor Coffee and 2 projects.");

    // Later, from the archived list
    await page.reload();
    await page.getByLabel("Filter clients by status").selectOption("archived");
    await page.getByRole("button", { name: "More actions for Harbor Coffee" }).press("Enter");
    await expect(page.getByRole("menuitem", { name: "Restore" })).toBeFocused();
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Restore Harbor Coffee and its 2 projects?" });
    await expect(dialog.getByRole("button", { name: "Restore both" })).toBeFocused();
    await expect(dialog.getByRole("button", { name: "Restore client only" })).toBeVisible();
    expect(await isArchived(db, id)).toBe(true);
    await page.keyboard.press("Enter");

    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("client-toast")).toContainText("Restored Harbor Coffee and its 2 projects.");
    await expect(page.getByTestId("clients-empty")).toContainText("No archived clients");
    await page.goto("/projects");
    await expect(page.getByTestId("project-row")).toHaveCount(2);
    await expect(page.getByTestId("project-row").filter({ hasText: "Harbor Coffee 0" })).toBeVisible();
    await expect(page.getByTestId("project-row").filter({ hasText: "Harbor Coffee 1" })).toBeVisible();
    expect(await archivedProjects(db, id)).toEqual(["Dropped earlier"]);
  });

  test("the restore question can be cancelled, or answered with the client only (CLK-193)", async ({ page, db, workspace }) => {
    // A long name without a space, on the narrowest phone: the question must still fit across.
    const name = "HarborCoffeeRoastersAndProvisionsInternationalHoldings";
    const id = await seedArchivedTogether(db, workspace, name, 1);
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto("/clients?status=archived");
    await restoreFromMenu(page, name);
    const dialog = page.getByRole("dialog", { name: `Restore ${name} and its 1 project?` });
    await expect(dialog).toBeVisible();
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("button", { name: `More actions for ${name}` })).toBeFocused();
    expect(await isArchived(db, id)).toBe(true);

    await restoreFromMenu(page, name);
    await dialog.getByRole("button", { name: "Restore client only" }).click();
    await expect(dialog).toHaveCount(0);
    const toast = page.getByTestId("client-toast");
    await expect(toast).toContainText(`${name} restored. Its archived projects stay archived.`);
    await expect(toast.getByRole("link", { name: "View archived projects" })).toBeVisible();
    expect(await isArchived(db, id)).toBe(false);
    expect(await archivedProjects(db, id)).toEqual([`${name} 0`]);
  });

  test("of two people answering the restore question, the second is told it was already restored (CLK-193)", async ({ page, context, db, workspace }) => {
    const id = await seedArchivedTogether(db, workspace, "Globex", 2);
    const second = await context.newPage();
    const questions = [];
    for (const tab of [page, second]) {
      await tab.goto("/clients?status=archived");
      await restoreFromMenu(tab, "Globex");
      questions.push(tab.getByRole("dialog", { name: "Restore Globex and its 2 projects?" }));
    }
    await questions[0]!.getByRole("button", { name: "Restore both" }).click();
    await expect(page.getByTestId("client-toast")).toContainText("Restored Globex and its 2 projects.");

    await questions[1]!.getByRole("button", { name: "Restore both" }).click();
    await expect(second.getByTestId("restore-client-error")).toContainText("Globex was already restored or has changed since");
    await expect(second.getByTestId("client-toast")).toHaveCount(0);
    expect(await isArchived(db, id)).toBe(false);
    expect(await archivedProjects(db, id)).toEqual([]);
  });

  test("a list drawn before the client was archived with projects does not restore it without asking (CLK-193)", async ({ page, db, workspace }) => {
    const id = await seedClient(db, workspace, "Globex", 2);
    await db`update clients set archived_at = now() where id = ${id}`;
    await page.goto("/clients?status=archived");
    await expect(page.getByTestId("client-row")).toContainText("Globex");
    // Meanwhile it is restored and archived again, this time with its projects.
    await db.begin(async (tx) => {
      await tx`update clients set archived_at = now() where id = ${id}`;
      await tx`update projects set archived_at = now() where client_id = ${id}`;
    });

    await restoreFromMenu(page, "Globex");
    await expect(page.getByTestId("client-toast")).toContainText('"Globex" now has 2 projects archived with it. Choose Restore again.');
    expect(await isArchived(db, id)).toBe(true);
    await restoreFromMenu(page, "Globex");
    await expect(page.getByRole("dialog", { name: "Restore Globex and its 2 projects?" })).toBeVisible();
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

  test("an Undo pressed without a connection says so, keeps Undo past 10 s, and works once back online (CLK-170)", async ({ page, db, workspace }) => {
    const id = await seedClient(db, workspace, "Globex", 1);
    const errors = pageErrors(page);
    await page.clock.install();
    await page.goto("/clients");
    await archiveFromMenu(page, "Globex");
    await page.getByRole("dialog").getByRole("button", { name: "Archive client and projects" }).click();
    const toast = page.getByTestId("client-toast");
    await expect(toast).toContainText("Archived Globex and 1 project.");

    await page.context().setOffline(true);
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(toast).toContainText(UNDO_UNCONFIRMED("Globex"));
    await page.clock.runFor(60_000);
    await expect(toast.getByRole("button", { name: "Undo" })).toBeVisible();
    await expect(toast.getByRole("button", { name: "Dismiss" })).toBeVisible();

    await page.context().setOffline(false);
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(toast).toContainText("Restored Globex and its 1 project.");
    await expect(page.getByTestId("client-row")).toContainText("Globex");
    expect(await isArchived(db, id)).toBe(false);
    expect(errors).toEqual([]);
  });

  test("archiving and restoring without a connection say so instead of failing silently (CLK-170)", async ({ page, db, workspace }) => {
    const solo = await seedClient(db, workspace, "Solo");
    await seedClient(db, workspace, "Globex", 1);
    const errors = pageErrors(page);
    await page.goto("/clients");
    await expect(page.getByTestId("client-row")).toHaveCount(2);

    await page.context().setOffline(true);
    await archiveFromMenu(page, "Solo");
    const toast = page.getByTestId("client-toast");
    await expect(toast).toContainText("Couldn't confirm that Solo was archived: no answer from the server.");

    await archiveFromMenu(page, "Globex");
    const dialog = page.getByRole("dialog", { name: 'Archive "Globex"?' });
    await dialog.getByRole("button", { name: "Archive client and projects" }).click();
    await expect(dialog.getByTestId("archive-client-error")).toContainText("Couldn't confirm that Globex was archived: no answer from the server.");
    expect(await isArchived(db, solo)).toBe(false);

    await page.context().setOffline(false);
    await db`update clients set archived_at = now() where id = ${solo}`;
    await page.goto("/clients?status=archived");
    await expect(page.getByTestId("client-row")).toContainText("Solo");
    await page.context().setOffline(true);
    await page.getByRole("button", { name: "More actions for Solo" }).click();
    await page.getByRole("menuitem", { name: "Restore" }).click();
    await expect(toast).toContainText("Couldn't confirm that Solo was restored: no answer from the server.");
    expect(errors).toEqual([]);
  });

  for (const projects of [1, 0]) {
    test(`archiving by keyboard with ${projects} projects puts focus on Undo, announces it and holds the toast (CLK-170)`, async ({ page, db, workspace }) => {
      await seedClient(db, workspace, "Globex", projects);
      await page.clock.install();
      await page.goto("/clients");
      await page.getByRole("button", { name: "More actions for Globex" }).press("Enter");
      await expect(page.getByRole("menuitem", { name: "Archive" })).toBeFocused();
      await page.keyboard.press("Enter");
      if (projects > 0) {
        await expect(page.getByRole("button", { name: "Cancel" })).toBeFocused();
        await page.keyboard.press("Tab");
        await page.keyboard.press("Enter");
      }

      const toast = page.locator('[aria-live="polite"]').getByTestId("client-toast");
      const undo = toast.getByRole("button", { name: "Undo" });
      await expect(undo).toBeFocused();
      await expect(undo).toHaveAccessibleDescription(projects > 0 ? "Archived Globex and 1 project." : "Archived Globex.");
      await page.clock.runFor(60_000);
      await expect(undo).toBeFocused();

      // Once focus leaves, the rest of the 10 s runs out.
      await page.getByLabel("Search clients").focus();
      await page.clock.runFor(10_500);
      await expect(page.getByTestId("client-toast")).toHaveCount(0);
    });
  }

  test("a mouse archive leaves focus alone and the toast waits while the pointer is on it (CLK-170)", async ({ page, db, workspace }) => {
    await seedClient(db, workspace, "Solo");
    await page.clock.install();
    await page.goto("/clients");
    await archiveFromMenu(page, "Solo");
    const toast = page.getByTestId("client-toast");
    await expect(toast).toContainText("Archived Solo.");
    await expect(toast.getByRole("button", { name: "Undo" })).not.toBeFocused();
    await toast.hover();
    await page.clock.runFor(60_000);
    await expect(toast).toBeVisible();
    await page.mouse.move(0, 0);
    await page.clock.runFor(10_500);
    await expect(toast).toHaveCount(0);
  });

  test("a refused Undo refreshes the list behind the message (CLK-170)", async ({ page, db, workspace }) => {
    const id = await seedClient(db, workspace, "Solo");
    await page.goto("/clients");
    await archiveFromMenu(page, "Solo");
    const toast = page.getByTestId("client-toast");
    await expect(toast).toContainText("Archived Solo.");
    await expect(page.getByTestId("clients-empty")).toBeVisible();
    // Restored somewhere else, so this Undo has nothing left to undo.
    await db`update clients set archived_at = null where id = ${id}`;
    await toast.getByRole("button", { name: "Undo" }).click();
    await expect(toast).toContainText("can no longer be undone");
    await expect(page.getByTestId("client-row")).toContainText("Solo");
  });

  test("when the live project count has fallen to 0, the question stops offering to archive projects (CLK-170)", async ({ page, db, workspace }) => {
    const id = await seedClient(db, workspace, "Globex", 1);
    await page.goto("/clients");
    await archiveFromMenu(page, "Globex");
    const dialog = page.getByRole("dialog", { name: 'Archive "Globex"?' });
    await expect(dialog).toContainText("Globex has 1 active project.");
    await db`update projects set archived_at = now() where client_id = ${id}`;
    await dialog.getByRole("button", { name: "Archive client and projects" }).click();
    await expect(dialog.getByTestId("archive-client-error")).toContainText('"Globex" now has no active projects');
    await expect(dialog).toContainText("Globex has no active projects.");
    await expect(dialog).not.toContainText("archives them too");
    await dialog.getByRole("button", { name: "Archive client", exact: true }).click();
    await expect(page.getByTestId("client-toast")).toContainText("Archived Globex.");
  });

  test("restoring a client with no archived projects does not mention any (CLK-170)", async ({ page, db, workspace }) => {
    await db`insert into clients (workspace_id, name, archived_at) values (${workspace.id}, 'Solo', now())`;
    await page.goto("/clients?status=archived");
    await page.getByRole("button", { name: "More actions for Solo" }).click();
    await page.getByRole("menuitem", { name: "Restore" }).click();
    const toast = page.getByTestId("client-toast");
    await expect(toast).toHaveText("Solo restored.");
  });

  for (const [doing, act] of [
    ["typing", (page: Page) => page.getByLabel("New client name").pressSequentially("Blue")],
    ["clicking", (page: Page) => page.getByLabel("New client name").click()],
  ] as const) {
    test(`an answer that arrives after ${doing} leaves focus where it is (CLK-170)`, async ({ page, db, workspace }) => {
      const id = await seedClient(db, workspace, "Solo");
      await page.goto("/clients");
      const release = await holdActions(page);
      await archiveByKeyboard(page, "Solo");
      await act(page);
      release();
      await expect(toastSaying(page, "Archived Solo.")).toBeVisible();
      await expect(page.getByTestId("clients-empty")).toBeVisible();
      await expect(page.getByLabel("New client name")).toBeFocused();
      await page.keyboard.press("Space");
      expect(await isArchived(db, id)).toBe(true);
    });
  }

  test("a second Undo refused after a lost answer says the first may have gone through (CLK-170)", async ({ page, db, workspace }) => {
    const id = await seedClient(db, workspace, "Solo");
    await page.goto("/clients");
    await archiveFromMenu(page, "Solo");
    await expect(toastSaying(page, "Archived Solo.")).toBeVisible();
    await loseNextAnswer(page);
    await undoIn(toastSaying(page, "Archived Solo.")).click();
    const kept = toastSaying(page, UNDO_UNCONFIRMED("Solo"));
    await expect(kept).toBeVisible();
    expect(await isArchived(db, id)).toBe(false);

    await undoIn(kept).click();
    await expect(toastSaying(page, "The earlier Undo of archiving Solo may have gone through: check the list.")).toBeVisible();
    await expect(page.getByTestId("client-toast")).not.toContainText("Nothing was restored");
    await expect(page.getByTestId("client-row")).toContainText("Solo");
  });

  test("an archive whose answer is lost is worded as unconfirmed (CLK-170)", async ({ page, db, workspace }) => {
    const id = await seedClient(db, workspace, "Solo");
    await page.goto("/clients");
    await loseNextAnswer(page);
    await archiveFromMenu(page, "Solo");
    await expect(page.getByTestId("client-toast")).toContainText("Couldn't confirm that Solo was archived");
    expect(await isArchived(db, id)).toBe(true);
  });

  test("signed out in another tab: says so, offers a log-in, and Undo works after it (CLK-170)", async ({ page, db, account, workspace }) => {
    const id = await seedClient(db, workspace, "Solo");
    await seedClient(db, workspace, "Other");
    await page.goto("/clients");
    // The person's own choice, through the switcher: the login below has to come back to it (CLK-400).
    await switchTo(page, "E2E Home");
    await switchTo(page, workspace.name);
    await page.goto("/clients");
    await archiveFromMenu(page, "Solo");
    const offer = toastSaying(page, "Archived Solo.");
    await expect(offer).toBeVisible();
    // Only the session goes, as when it ends: what the browser remembers stays, and so does the worker's shared session.
    await page.context().clearCookies({ name: /session/ });

    await undoIn(offer).click();
    const kept = toastSaying(page, `Couldn't undo archiving Solo: ${SIGNED_OUT_REASON}`);
    await expect(undoIn(kept)).toBeVisible();
    await archiveFromMenu(page, "Other");
    await expect(toastSaying(page, `Couldn't archive Other: ${SIGNED_OUT_REASON}`)).toBeVisible();

    const opened = page.waitForEvent("popup");
    await kept.getByRole("link", { name: "Log in in a new tab" }).click();
    const login = await opened;
    // Not before the page is hydrated: a native post of the login form answers 500 (it has its own ticket).
    await login.waitForLoadState("networkidle");
    await login.getByLabel("Email").fill(account.email);
    await login.getByLabel("Password").fill(ACCOUNT_PASSWORD);
    await submitted(login, () => login.getByRole("button", { name: "Log in" }).click());
    await expect(login.getByRole("heading", { level: 1, name: "Clients" })).toBeVisible();
    await expect(login.getByTestId("workspace-name").first()).toHaveText(workspace.name);

    await undoIn(kept).click();
    await expect(toastSaying(page, "Restored Solo.")).toBeVisible();
    expect(await isArchived(db, id)).toBe(false);
  });

  test("a server error is not blamed on the connection (CLK-170)", async ({ page, db, workspace }) => {
    const id = await seedClient(db, workspace, "Solo");
    await page.goto("/clients");
    // Only this test's workspace: the database is shared with the tests running beside this one.
    const name = `fail_${workspace.id.replaceAll("-", "")}`;
    await db.unsafe(`create function ${name}() returns trigger language plpgsql as $$ begin raise exception 'forced'; end $$`);
    await db.unsafe(`create trigger ${name} before update on clients for each row when (old.workspace_id = '${workspace.id}') execute function ${name}()`);
    try {
      await archiveFromMenu(page, "Solo");
      await expect(page.getByTestId("client-toast")).toContainText("Couldn't confirm that Solo was archived: something went wrong on the server.");
    } finally {
      await db.unsafe(`drop trigger ${name} on clients`);
      await db.unsafe(`drop function ${name}()`);
    }
    expect(await isArchived(db, id)).toBe(false);
  });

  test("a tab left open across a deploy says to reload, and offers no Undo that cannot work (CLK-170)", async ({ page, db, workspace }) => {
    await seedClient(db, workspace, "Solo");
    await seedClient(db, workspace, "Other");
    await page.goto("/clients");
    await archiveFromMenu(page, "Solo");
    await expect(toastSaying(page, "Archived Solo.")).toBeVisible();
    await onActions(page, (route) => route.continue({ headers: { ...route.request().headers(), "next-action": "0".repeat(42) } }));

    await undoIn(toastSaying(page, "Archived Solo.")).click();
    await expect(page.getByTestId("client-toast")).toContainText(`Couldn't undo archiving Solo: ${OUTDATED_REASON}`);
    await expect(page.getByRole("button", { name: "Undo" })).toHaveCount(0);
    await archiveFromMenu(page, "Other");
    await expect(page.getByTestId("client-toast")).toContainText(`Couldn't archive Other: ${OUTDATED_REASON}`);
  });

  test("a notice without an Undo leaves a kept Undo alone, and Escape dismisses it (CLK-170)", async ({ page, db, workspace }) => {
    const solo = await seedClient(db, workspace, "Solo");
    await seedClient(db, workspace, "Other");
    await page.clock.install();
    await page.goto("/clients");
    await archiveFromMenu(page, "Solo");
    await expect(toastSaying(page, "Archived Solo.")).toBeVisible();
    await page.context().setOffline(true);
    await undoIn(toastSaying(page, "Archived Solo.")).click();
    const kept = toastSaying(page, UNDO_UNCONFIRMED("Solo"));
    await expect(kept).toBeVisible();

    await archiveFromMenu(page, "Other");
    await expect(toastSaying(page, "Couldn't confirm that Other was archived")).toBeVisible();
    await page.clock.runFor(60_000);
    await expect(toastSaying(page, "Other")).toHaveCount(0);
    await expect(undoIn(kept)).toBeVisible();

    await page.context().setOffline(false);
    await undoIn(kept).press("Escape");
    await expect(page.getByTestId("client-toast")).toHaveCount(0);
    expect(await isArchived(db, solo)).toBe(true);
  });

  test("a later archive offers its Undo beside a kept one, and both work (CLK-170)", async ({ page, db, workspace }) => {
    await seedClient(db, workspace, "Solo");
    const other = await seedClient(db, workspace, "Other");
    await page.goto("/clients");
    await archiveFromMenu(page, "Solo");
    await expect(toastSaying(page, "Archived Solo.")).toBeVisible();
    await loseNextAnswer(page);
    await undoIn(toastSaying(page, "Archived Solo.")).click();
    const kept = toastSaying(page, UNDO_UNCONFIRMED("Solo"));
    await expect(kept).toBeVisible();

    await archiveFromMenu(page, "Other");
    await undoIn(toastSaying(page, "Archived Other.")).click();
    await expect(toastSaying(page, "Restored Other.")).toBeVisible();
    await expect(undoIn(kept)).toBeVisible();
    expect(await isArchived(db, other)).toBe(false);
  });

  test("after an Undo by keyboard, focus lands on the restored client's row (CLK-170)", async ({ page, db, workspace }) => {
    await seedClient(db, workspace, "Solo");
    await page.goto("/clients");
    await archiveByKeyboard(page, "Solo");
    await expect(undoIn(page.getByTestId("client-toast"))).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("button", { name: "More actions for Solo" })).toBeFocused();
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
    // eslint-disable-next-line no-restricted-properties -- proves a late 250 ms debounce changes nothing: no state says it has passed
    await page.waitForTimeout(500);

    await expect(page).toHaveURL(/[?&]status=archived(&|$)/);
    await expect(page).toHaveURL(/[?&]q=acme(&|$)/);
    await expect(page.getByLabel("Filter clients by status")).toHaveValue("archived");
    await expect(page.getByTestId("client-row")).toHaveText(["Acme Old"]);
  });

  test("a second filter change made before the first has landed keeps it (B08)", async ({ page }) => {
    await page.goto("/tracker");
    await page.goto("/clients");
    // The page the first change asks for is held, so the address bar still shows neither when the second is made.
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(
      (url) => url.pathname === "/clients",
      async (route) => {
        if (route.request().headers()["rsc"]) await held;
        await route.fallback();
      },
    );
    await page.getByLabel("Filter clients by status").selectOption("archived");
    const searched = page.waitForRequest((request) => new URL(request.url()).searchParams.get("q") === "acme");
    await page.getByLabel("Search clients").fill("acme");
    await searched;
    release();

    await expect(page).toHaveURL(/[?&]q=acme(&|$)/);
    await expect(page).toHaveURL(/[?&]status=archived(&|$)/);
    await expect(page.getByLabel("Filter clients by status")).toHaveValue("archived");
  });

  test("a search typed before the archived list has landed keeps the filter (B08)", async ({ page }) => {
    await page.goto("/clients?q=zzz");
    // The page the link asks for is held, so the address bar still shows no filter when the search is typed in.
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(
      (url) => url.pathname === "/clients",
      async (route) => {
        if (route.request().headers()["rsc"]) await held;
        await route.fallback();
      },
    );
    const asked = page.waitForRequest((request) => new URL(request.url()).searchParams.get("status") === "archived");
    await page.getByTestId("clients-empty").getByRole("link", { name: "archived list" }).click();
    await asked;
    const searched = page.waitForRequest((request) => new URL(request.url()).searchParams.get("q") === "zzzy");
    await page.getByLabel("Search clients").fill("zzzy");
    await searched;
    release();

    await expect(page).toHaveURL(/[?&]q=zzzy(&|$)/);
    await expect(page).toHaveURL(/[?&]status=archived(&|$)/);
    await expect(page.getByLabel("Filter clients by status")).toHaveValue("archived");
  });

  test("a rename whose answer is lost says so and keeps what was typed", async ({ page, db, workspace }) => {
    await seedClient(db, workspace, "Acme");
    await page.goto("/clients");
    await page.getByRole("button", { name: "Rename Acme" }).click();
    await page.getByLabel("Client name", { exact: true }).fill("Acme Ltd");
    await loseNextAnswer(page);

    await page.getByLabel("Client name", { exact: true }).press("Enter");

    await expect(page.getByTestId("client-row").getByRole("alert")).toHaveText("Couldn't confirm that Acme was renamed: no answer from the server. Check your connection and try again.");
    await expect(page.getByLabel("Client name", { exact: true })).toHaveValue("Acme Ltd");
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
    await page.getByRole("button", { name: "Invite", exact: true }).click();
    await page.getByLabel("Add new member").fill(memberEmail);
    await page.getByLabel("Role", { exact: true }).selectOption("member");
    await page.getByRole("button", { name: "Create invite" }).click();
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

test("deleting the last client of a page shows the page before, with focus on a row", async ({ page, db, workspace }) => {
  await seedRows(db, workspace, "clients", 51, { archived: true });
  await page.goto("/clients?status=archived&page=2");
  await page.getByRole("button", { name: "More actions for Client 0051" }).click();
  await page.getByRole("menuitem", { name: "Delete" }).click();
  await page.getByRole("button", { name: "Delete client" }).click();
  await expect(page.getByTestId("client-row")).toHaveCount(50);
  await expect(page).toHaveURL(/\/clients\?status=archived$/);
  const beside = page.getByRole("button", { name: "More actions for Client 0050" });
  await expect(beside).toBeFocused();
  await expect(beside).toBeInViewport();
});

for (const projects of [0, 1]) {
  test(`Undo after a page emptied, with ${projects} projects, brings the client back and keeps focus on screen`, async ({ page, db, workspace }) => {
    await seedRows(db, workspace, "clients", 51);
    if (projects > 0) await addProjectTo(db, workspace, "Client 0051");
    await page.goto("/clients?page=2");
    await page.getByRole("button", { name: "More actions for Client 0051" }).press("Enter");
    await expect(page.getByRole("menuitem", { name: "Archive" })).toBeFocused();
    await page.keyboard.press("Enter");
    if (projects > 0) {
      await expect(page.getByRole("button", { name: "Cancel" })).toBeFocused();
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
    }
    await expect(page).toHaveURL(/\/clients$/);
    await expect(page.getByTestId("client-row")).toHaveCount(50);
    const toast = page.getByTestId("client-toast");
    await expect(toast.getByRole("button", { name: "Undo" })).toBeFocused();
    await page.keyboard.press("Enter");

    // It is back on page 2, so the list stays where it is and the search box takes focus.
    await expect(toast).toContainText("Restored Client 0051");
    await expect(page.getByRole("navigation", { name: "Pages" })).toContainText("Showing 1–50 of 51");
    await expect(page).toHaveURL(/\/clients$/);
    await expect(page.getByLabel("Search clients")).toBeFocused();
  });
}

test("restoring the last archived client of a page shows the page before, with focus on a row", async ({ page, db, workspace }) => {
  await seedRows(db, workspace, "clients", 51, { archived: true });
  await page.goto("/clients?status=archived&page=2");
  await page.getByRole("button", { name: "More actions for Client 0051" }).click();
  await page.getByRole("menuitem", { name: "Restore" }).click();
  await expect(page.getByTestId("client-row")).toHaveCount(50);
  await expect(page).toHaveURL(/\/clients\?status=archived$/);
  await expect(page.getByRole("button", { name: "More actions for Client 0050" })).toBeFocused();
});

// Restore asks about the projects archived with the client (CLK-193), also on the last row of a page (CLK-409).

/** 51 archived clients, the last one archived together with a project. */
async function openLastArchivedPage(page: Page, db: postgres.Sql, workspace: Workspace): Promise<string> {
  await seedRows(db, workspace, "clients", 51, { archived: true });
  const id = await addProjectTo(db, workspace, "Client 0051");
  await page.goto("/clients?status=archived&page=2");
  await page.getByRole("button", { name: "More actions for Client 0051" }).press("Enter");
  await expect(page.getByRole("menuitem", { name: "Restore" })).toBeFocused();
  await page.keyboard.press("Enter");
  return id;
}

for (const [answer, left] of [["Restore both", []], ["Restore client only", ["Side"]]] as const) {
  test(`${answer} on the last client of a page shows the page before, with focus on a row`, async ({ page, db, workspace }) => {
    const id = await openLastArchivedPage(page, db, workspace);
    const dialog = page.getByRole("dialog", { name: "Restore Client 0051 and its 1 project?" });
    await dialog.getByRole("button", { name: answer }).press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(page.getByTestId("client-toast")).toContainText("Client 0051");
    await expect(page.getByTestId("client-row")).toHaveCount(50);
    await expect(page).toHaveURL(/\/clients\?status=archived$/);
    await expect(page.getByRole("button", { name: "More actions for Client 0050" })).toBeFocused();
    expect(await archivedProjects(db, id)).toEqual(left);
  });
}

test("canceling the restore question leaves the last row of a page, with focus on its button", async ({ page, db, workspace }) => {
  const id = await openLastArchivedPage(page, db, workspace);
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).press("Enter");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "More actions for Client 0051" })).toBeFocused();
  await expect(page).toHaveURL(/\/clients\?status=archived&page=2$/);
  expect(await isArchived(db, id)).toBe(true);
});

test("a refused answer keeps the question, the row and the page", async ({ page, db, workspace, account }) => {
  const id = await openLastArchivedPage(page, db, workspace);
  // Demoted after the page was drawn: the server refuses the answer.
  await db`update workspace_members set role = 'member' where workspace_id = ${workspace.id} and user_id = ${account.userId}`;
  await page.getByRole("dialog").getByRole("button", { name: "Restore both" }).press("Enter");
  await expect(page.getByTestId("restore-client-error")).toContainText("Only workspace owners and admins");
  await expect(page).toHaveURL(/\/clients\?status=archived&page=2$/);
  expect(await isArchived(db, id)).toBe(true);
});

for (const projects of [0, 1]) {
  test(`archiving the last client of a page by mouse, with ${projects} projects, shows the page before with focus on a row`, async ({ page, db, workspace }) => {
    await seedRows(db, workspace, "clients", 51);
    if (projects > 0) await addProjectTo(db, workspace, "Client 0051");
    await page.goto("/clients?page=2");
    await archiveFromMenu(page, "Client 0051");
    if (projects > 0) await page.getByRole("dialog").getByRole("button", { name: "Archive client and projects" }).click();
    await expect(page.getByTestId("client-row")).toHaveCount(50);
    await expect(page).toHaveURL(/\/clients$/);
    await expect(page.getByRole("button", { name: "More actions for Client 0050" })).toBeFocused();
    await expect(page.getByTestId("client-toast").getByRole("button", { name: "Undo" })).toBeVisible();
  });
}

test("Show it puts focus on the client it shows", async ({ page, db, workspace }) => {
  await seedRows(db, workspace, "clients", 50);
  await page.goto("/clients");
  await page.getByLabel("New client name").fill("Zebra");
  await page.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("link", { name: "Show it" }).click();
  await expect(page.getByTestId("client-row")).toHaveText([/Zebra/]);
  await expect(page.getByRole("button", { name: "More actions for Zebra" })).toBeFocused();
});
