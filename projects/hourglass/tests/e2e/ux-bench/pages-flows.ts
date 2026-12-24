// P1, P2, T1, T2, R1, R2, R3: what people do on the Projects, Team and Reports pages, recorded like F1 to F5. What a flow
// changed is read from the database, so it does not matter how a variant shows it.
import { expect, type Browser, type BrowserContextOptions, type Locator, type Page } from "@playwright/test";
import type postgres from "postgres";
import type { Flow } from "../../../scripts/lib/ux-bench";
import { localDate, rangePreset, addDays } from "../../../src/lib/time";
import { record, type Recorded, type Steps } from "./flows";
import { settle, Unavailable } from "./page";
import { createProject, dialogOf, firstVisible, isSelect, needOne, searchProjects } from "./pages-controls";
import { RANGES, type PagesSeed } from "./pages-seed";

type Ctx = Steps & { db: postgres.Sql; workspaceId: string };

const NEW_PROJECT = "Launch plan by ux-bench";
const INVITEE = "flow.invite@ux.example.test";

const rows = (page: Page, testId: string) => page.locator(`[data-testid="${testId}"], [data-ux="data"] [data-item-id]`).filter({ visible: true });

/** Picking from a native select costs what a custom picker costs: one click to open it, one to choose. */
async function pick({ click }: Steps, select: Locator, label: string) {
  await click({ click: () => select.focus() });
  await click({ click: async () => void (await select.selectOption({ label })) });
}

/** A query's single value, asked until it is what the flow should have left behind. */
const stored = (value: () => Promise<unknown>, what: string) => expect.poll(value, { message: what, timeout: 5000 });

async function createFlow({ page, click, db, workspaceId }: Ctx) {
  await click(await createProject(page));
  const dialog = dialogOf(page);
  await dialog.waitFor({ timeout: 3000 }).catch(() => {
    throw new Unavailable("Create project opened no dialog");
  });
  await (await needOne("project name field", dialog.getByLabel("Project name"), dialog.getByRole("textbox", { name: /name/i }))).fill(NEW_PROJECT);
  await click(await needOne("Create button", dialog.getByRole("button", { name: /^(create|save|add)( project)?$/i })));
  await stored(async () => (await db`select 1 from projects where workspace_id = ${workspaceId} and name = ${NEW_PROJECT}`).length, "the project was not created").toBe(1);
  await expect(rows(page, "project-row").filter({ hasText: NEW_PROJECT }).first(), "the new project is not in the list").toBeVisible();
}

/** A row's action: a button of its own, else an item of its menu. */
async function rowAction({ page, click }: Steps, row: Locator, name: RegExp) {
  const direct = await firstVisible(row.getByRole("button", { name }));
  if (direct) return click(direct);
  await click(await needOne("row menu", row.getByRole("button", { name: /more|actions|options|menu/i })));
  await click(await needOne(`${name.source} action`, page.getByRole("menuitem", { name }), page.getByRole("button", { name })));
}

async function showStatus(steps: Steps, status: "Active" | "Archived") {
  const { page, click } = steps;
  const name = new RegExp(`^${status}`, "i");
  const select = await firstVisible(page.getByLabel(/filter projects by status|^status$/i));
  if (select && (await isSelect(select))) return pick(steps, select, status);
  if (select) await click(select);
  await click(await needOne(`${status} status control`, page.getByRole("option", { name }), page.getByRole("menuitemradio", { name }), page.getByRole("radio", { name }), page.getByRole("tab", { name }), page.getByRole("button", { name }), page.getByRole("link", { name })));
}

async function searchAndArchive(steps: Ctx) {
  const { page, click, db, workspaceId } = steps;
  const row = (name: string) => rows(page, "project-row").filter({ hasText: name });
  const archived = async () => (await db<{ archived: boolean }[]>`select archived_at is not null as archived from projects where workspace_id = ${workspaceId} and name = 'Website redesign'`)[0]!.archived;
  const search = await searchProjects(page);
  await search.fill("Mobile");
  await expect(row("Website redesign"), "searching did not narrow the list").toHaveCount(0);
  await expect(row("Mobile app").first()).toBeVisible();
  const clear = await firstVisible(page.getByRole("button", { name: /clear( search| filters| all)?$/i }));
  if (clear) await click(clear);
  else await search.fill("");
  await expect(row("Website redesign").first(), "clearing the search did not bring the list back").toBeVisible();

  await rowAction(steps, row("Website redesign").first(), /^archive/i);
  const confirm = await firstVisible(dialogOf(page).getByRole("button", { name: /^archive/i }));
  if (confirm) await click(confirm);
  await stored(archived, "the project was not archived").toBe(true);

  const undo = page.getByRole("button", { name: /^undo/i }).filter({ visible: true }).first();
  if (await undo.waitFor({ timeout: 1500 }).then(() => true, () => false)) await click(undo);
  else {
    await showStatus(steps, "Archived");
    await rowAction(steps, row("Website redesign").first(), /^(restore|unarchive)/i);
    await stored(archived, "the project was not restored").toBe(false);
    await showStatus(steps, "Active");
  }
  await stored(archived, "the project was not restored").toBe(false);
  await expect(row("Website redesign").first(), "the restored project is not in the list").toBeVisible();
}

const COPY = /copy( invite)?( link)?/i;

async function inviteField(steps: Steps) {
  const { page, click } = steps;
  const fields = () => [page.getByLabel("Add new member"), page.getByRole("textbox", { name: /e-?mail/i })];
  const shown = await firstVisible(...fields());
  if (shown) return shown;
  await click(await needOne("Invite button", page.getByRole("button", { name: /^(?!copy|revoke).*invite|add (member|people)/i })));
  await dialogOf(page).or(page.getByRole("textbox", { name: /e-?mail/i })).first().waitFor({ timeout: 3000 }).catch(() => {});
  return needOne("email field for an invite", ...fields());
}

async function inviteAndCopy(steps: Ctx) {
  const { page, click, db, workspaceId } = steps;
  const token = async () => (await db<{ token: string }[]>`select token from workspace_invites where workspace_id = ${workspaceId} and email = ${INVITEE}`)[0]?.token;
  await (await inviteField(steps)).fill(INVITEE);
  const form = (await firstVisible(dialogOf(page))) ?? page.locator("main");
  await click(await needOne("send invite button", form.getByRole("button", { name: /^(send |create )?invit(e|ation)( member| person| people| link)?$|^add( member)?$/i })));
  await stored(async () => (await token()) !== undefined, "no invite was created").toBe(true);
  await settle(page);
  // Redesigned pages have a Copy link button. Today's shows the link as text that one click selects whole.
  const copy = await firstVisible(
    rows(page, "invite-row").filter({ hasText: INVITEE }).getByRole("button", { name: COPY }),
    page.locator('[data-ux="data"], [data-testid="invite-row"]').filter({ hasText: INVITEE }).getByRole("button", { name: COPY }),
    dialogOf(page).getByRole("button", { name: COPY }),
    page.getByRole("status").getByRole("button", { name: COPY }),
    page.locator('[data-testid="invite-row"], li, tr').filter({ hasText: INVITEE }).getByRole("button", { name: COPY }),
  );
  if (copy) await click(copy);
  else {
    await click(await needOne("Copy link button or selectable link", page.getByTestId("invite-link")));
    await page.keyboard.press("ControlOrMeta+c");
  }
  const secret = (await token())!;
  // A boolean, so a failure never prints the link.
  await stored(async () => (await page.evaluate(() => navigator.clipboard.readText())).includes(secret), "the clipboard does not hold the new invite's link").toBe(true);
}

async function changeRole(steps: Ctx) {
  const { page, click, db, workspaceId } = steps;
  const name = "Sam Okafor";
  const role = async () => (await db<{ role: string }[]>`
    select m.role from workspace_members m join "user" u on u.id = m.user_id where m.workspace_id = ${workspaceId} and u.name = ${name}`)[0]!.role;
  const row = rows(page, "member-row").filter({ hasText: name }).first();
  const control = await needOne(
    `role control for ${name}`,
    row.getByLabel(`Role for ${name}`),
    row.getByRole("combobox", { name: /role/i }),
    row.getByRole("button", { name: /role|^member$/i }),
  );
  if (await isSelect(control)) await pick(steps, control, "Admin");
  else {
    await click(control);
    const admin = /^admin/i;
    await click(await needOne("Admin choice", page.getByRole("option", { name: admin }), page.getByRole("menuitemradio", { name: admin }), page.getByRole("menuitem", { name: /(^|to )admin/i }), page.getByRole("radio", { name: admin })));
  }
  // Then whatever the page asks for: a Save button, a confirmation, or nothing.
  const next = /^(save|confirm|apply|change|make|yes)/i;
  for (let step = 0; step < 2 && (await role()) !== "admin"; step++) {
    const button = await firstVisible(dialogOf(page).getByRole("button", { name: next }), row.getByRole("button", { name: next }), page.getByRole("button", { name: next }));
    if (!button) break;
    await click(button);
  }
  await stored(role, `${name} is not an admin`).toBe("admin");
}

const query = (page: Page) => new URL(page.url()).searchParams;

async function lastMonth(steps: Ctx) {
  const { page, click } = steps;
  const { start, end } = rangePreset("lastMonth", { now: new Date(), timeZone: "UTC", weekStartsOn: 1 });
  const wanted = `${localDate(start, "UTC")} ${addDays(localDate(end, "UTC"), -1)}`;
  const trigger = await needOne("date control", page.locator('[data-ux="date-trigger"]'), page.getByLabel("Date range"));
  if (await isSelect(trigger)) await pick(steps, trigger, "Last month");
  else {
    await click(trigger);
    const name = "Last month";
    await click(await needOne("Last month preset", page.getByRole("option", { name }), page.getByRole("button", { name }), page.getByRole("menuitem", { name }), page.getByRole("radio", { name })));
    const apply = await firstVisible(dialogOf(page).getByRole("button", { name: /^(apply|ok|done)$/i }));
    if (apply) await click(apply);
  }
  await expect.poll(() => `${query(page).get("from")} ${query(page).get("to")}`, { message: "the range is not last month" }).toBe(wanted);
}

async function filterByClient(steps: Ctx) {
  const { page, click } = steps;
  const name = /Acme Co/;
  const controls = () => [page.getByTestId("filter-client"), page.getByRole("button", { name: /^client\b/i }), page.getByRole("combobox", { name: /^client\b/i })];
  let control = await firstVisible(...controls());
  if (!control) {
    await click(await needOne("client filter", page.locator('[data-ux="filters-trigger"]'), page.getByRole("button", { name: /^filters\b/i })));
    control = await needOne("client filter", ...controls());
  }
  if (await isSelect(control)) await pick(steps, control, "Acme Co");
  else {
    await click(control);
    await click(await needOne("client choice", page.getByRole("option", { name }), page.getByRole("menuitemcheckbox", { name }), page.getByRole("checkbox", { name }), page.getByRole("menuitem", { name })));
  }
  await expect.poll(() => query(page).has("client"), { message: "the report is not filtered by client" }).toBe(true);
  await page.keyboard.press("Escape");
  await click(await needOne("way to clear the client filter", page.getByRole("button", { name: /remove.*(acme|client)/i }), page.getByRole("button", { name: /^(clear( all| filters)?|reset( filters)?|remove all)$/i })));
  await expect.poll(() => query(page).has("client"), { message: "the client filter was not cleared" }).toBe(false);
}

async function tabs({ page, click }: Ctx) {
  for (const [name, path] of [["Detailed", "/reports/detailed"], ["Weekly", "/reports/weekly"]] as const) {
    await click(await needOne(`${name} tab`, page.getByRole("link", { name, exact: true }), page.getByRole("tab", { name, exact: true })));
    await expect.poll(() => new URL(page.url()).pathname).toBe(path);
    await expect(page.locator('[data-ux="data"], [data-testid="detailed-table"], [data-testid="weekly-grid"]').filter({ visible: true }).first(), `${name} shows no data`).toBeVisible();
    expect(query(page).get("from"), `${name} lost the date range`).toBe(RANGES.week.from);
  }
}

const range = ({ from, to }: { from: string; to: string }) => `from=${from}&to=${to}`;

const FLOWS: { id: string; title: string; path: string; run: (ctx: Ctx) => Promise<void> }[] = [
  { id: "P1", title: "Create a project", path: "/projects", run: createFlow },
  { id: "P2", title: "Search, clear, archive a project and restore it", path: "/projects", run: searchAndArchive },
  { id: "T1", title: "Invite someone and copy the link", path: "/team", run: inviteAndCopy },
  { id: "T2", title: "Make a member an admin", path: "/team", run: changeRole },
  { id: "R1", title: "Change the range to last month", path: "/reports/summary", run: lastMonth },
  { id: "R2", title: "Filter by a client and clear it", path: `/reports/summary?${range(RANGES.year)}`, run: filterByClient },
  { id: "R3", title: "Summary, then Detailed, then Weekly", path: `/reports/summary?${range(RANGES.week)}`, run: tabs },
];

export async function recordPageFlows(browser: Browser, context: BrowserContextOptions, seed: PagesSeed, db: postgres.Sql, outDir: string) {
  const flows: Record<string, Flow> = {};
  for (const { id, title, path, run } of FLOWS) {
    const flow: Recorded = { id, title, run: (steps) => run({ ...steps, db, workspaceId: seed.main.id }) };
    const result = await record(browser, context, path, outDir, flow);
    flows[id] = { title, ...result, clicks: result.status === "ok" ? result.clicks : undefined };
    console.log(`ux-bench: ${id} ${result.status}${result.reason ? ` (${result.reason})` : ""}${result.status === "ok" ? `, ${result.clicks} clicks` : ""}`);
  }
  return flows;
}
