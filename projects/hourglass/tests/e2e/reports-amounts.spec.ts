// CLK-25: what billable time is worth, on the Summary and Detailed reports: for owners and admins, and never for a member.
import type { Locator, Page, Route } from "@playwright/test";
import type postgres from "postgres";
import { expect, test, type Workspace } from "./fixtures/account";
import { shownBox } from "./helpers";

test.use({ timezoneId: "UTC" });

type Box = Awaited<ReturnType<typeof shownBox>>;

const WEEK = "from=2026-03-09&to=2026-03-15";
const SUMMARY = `/reports/summary?${WEEK}&group=project&sub=description`;
const DETAILED = `/reports/detailed?${WEEK}`;

const addRate = (db: postgres.Sql, workspace: Workspace, minor: number, { projectId, currency = "USD" }: { projectId?: string; currency?: string } = {}) =>
  db`insert into billable_rates (workspace_id, project_id, currency, rate_minor, effective_from) values (${workspace.id}, ${projectId ?? null}, ${currency}, ${minor}, '2026-01-01Z')`;
const addProject = async (db: postgres.Sql, workspace: Workspace, name: string) =>
  (await db<{ id: string }[]>`insert into projects (workspace_id, name, color) values (${workspace.id}, ${name}, '#2563eb') returning id`)[0]!.id;
const addEntry = (db: postgres.Sql, workspace: Workspace, entry: { at: string; seconds: number; projectId: string | null; description: string; billable?: boolean }) => {
  const start = new Date(entry.at);
  return db`insert into time_entries (workspace_id, user_id, project_id, description, billable, started_at, ended_at, duration_seconds)
    values (${workspace.id}, ${workspace.userId}, ${entry.projectId}, ${entry.description}, ${entry.billable ?? true}, ${start}, ${new Date(start.getTime() + entry.seconds * 1000)}, ${entry.seconds})`;
};

/** 6 hours: three times 20 minutes at 100.00, 1:30 at 50.00, 1:00 that is not billable, and 2:30 of a project without a rate. */
async function seedWeek(db: postgres.Sql, workspace: Workspace) {
  const [website, app, onboarding] = [await addProject(db, workspace, "Website"), await addProject(db, workspace, "App"), await addProject(db, workspace, "Onboarding")];
  await addRate(db, workspace, 10_000, { projectId: website });
  await addRate(db, workspace, 5000, { projectId: app });
  for (const hour of ["09", "10", "11"]) await addEntry(db, workspace, { at: `2026-03-09T${hour}:00:00Z`, seconds: 1200, projectId: website, description: "Wireframes" });
  await addEntry(db, workspace, { at: "2026-03-10T09:00:00Z", seconds: 5400, projectId: app, description: "Release" });
  await addEntry(db, workspace, { at: "2026-03-11T09:00:00Z", seconds: 3600, projectId: app, description: "Standup", billable: false });
  await addEntry(db, workspace, { at: "2026-03-12T09:00:00Z", seconds: 9000, projectId: onboarding, description: "Kick-off" });
}

const sideways = (page: Page) => page.getByTestId("detailed-table").locator("[data-slot=table-container]").evaluate((el) => el.scrollWidth - el.clientWidth);
const group = (page: Page, name: string) => page.getByTestId("summary-group-row").filter({ hasText: name });
const row = (page: Page, description: string) => page.getByTestId("detailed-row").filter({ hasText: description });
const amount = (within: Locator) => within.getByTestId("detailed-amount");
const total = (page: Page) => page.getByTestId("summary-amount");

async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState("networkidle"); // the controls only work once the page has hydrated
}

test("amounts: an owner's Summary shows what each row is worth, adds up, and says how much time has no rate", async ({ page, db, workspace }) => {
  await seedWeek(db, workspace);
  await open(page, SUMMARY);
  await expect(total(page)).toHaveText("$174.99");
  await expect(page.getByTestId("summary-unpriced")).toHaveText("2:30:00 of the billable time has no rate, so it is not in the amount. Set a rate");
  const cells = async (name: string) => [await group(page, name).getByTestId("summary-row-billable").innerText(), await group(page, name).getByTestId("summary-row-amount").innerText()];
  expect(await cells("Website")).toEqual(["1:00:00", "$99.99"]);
  expect(await cells("App")).toEqual(["1:30:00", "$75.00"]);
  expect(await cells("Onboarding")).toEqual(["2:30:00", "—"]);
  await expect(page.getByTestId("summary-total-row").getByTestId("summary-row-amount")).toHaveText("$174.99");

  await group(page, "App").getByRole("button").click();
  await expect(page.getByTestId("summary-child-row").getByTestId("summary-row-amount")).toHaveText(["$75.00", "$0.00"]);
  await page.getByRole("link", { name: "Set a rate" }).click();
  await expect(page).toHaveURL(/\/settings$/);
});

test("amounts: an owner's Detailed shows each entry's rate and amount under the same total", async ({ page, db, workspace }) => {
  await seedWeek(db, workspace);
  await open(page, DETAILED);
  await expect(total(page)).toHaveText("$174.99");
  await expect(amount(row(page, "Wireframes"))).toHaveText(Array(3).fill("$33.33$100.00/h"));
  await expect(amount(row(page, "Release"))).toHaveText("$75.00$50.00/h");
  await expect(amount(row(page, "Standup"))).toHaveText("$0.00");
  await expect(amount(row(page, "Kick-off"))).toHaveText("—");
});

test("amounts: with a rate for all billable time there is no sentence, and an empty range is worth $0.00", async ({ page, db, workspace }) => {
  await seedWeek(db, workspace);
  await addRate(db, workspace, 0);
  await open(page, SUMMARY);
  await expect(group(page, "Onboarding").getByTestId("summary-row-amount")).toHaveText("$0.00");
  await expect(total(page)).toHaveText("$174.99");
  await expect(page.getByTestId("summary-unpriced")).toHaveCount(0);
  for (const report of ["summary", "detailed"]) {
    await open(page, `/reports/${report}?from=2026-02-02&to=2026-02-08`);
    await expect(total(page)).toHaveText("$0.00");
    await expect(page.getByTestId("summary-unpriced")).toHaveCount(0);
  }
});

test("amounts: a member sees billable time and no money, on the page and in what the server sends", async ({ page, db, workspace }) => {
  await db`update workspaces set currency = 'KWD' where id = ${workspace.id}`;
  await addRate(db, workspace, 91_357, { currency: "KWD" });
  await addEntry(db, workspace, { at: "2026-03-09T09:00:00Z", seconds: 3600, projectId: await addProject(db, workspace, "Website"), description: "Wireframes" });
  const MONEY = /"(amounts?|amountMinor|currency|minor|rateMinor|unpricedSeconds|worth)\\?":|KWD|91[.,]?357/g;
  const sent = async (path: string) => [...new Set((await (await page.request.get(path)).text()).match(MONEY) ?? [])].sort();

  // As the owner first, so the scan is known to look in the right place.
  expect(await sent(SUMMARY)).toEqual(expect.arrayContaining(["KWD", "91357", '"amount\\":', '"amounts\\":', '"minor\\":']));
  expect(await sent(DETAILED)).toEqual(expect.arrayContaining(["KWD", "91357", '"worth\\":', '"rateMinor\\":']));
  await db`update workspace_members set role = 'member' where workspace_id = ${workspace.id} and user_id = ${workspace.userId}`;

  for (const path of [SUMMARY, DETAILED]) {
    expect(await sent(path)).toEqual([]);
    await open(page, path);
    await expect(page.getByTestId("summary-billable")).toHaveText("1:00:00");
    await expect(page.getByRole("columnheader", { name: "Billable" })).toHaveCount(1);
    await expect(page.getByRole("columnheader", { name: "Amount" })).toHaveCount(0);
    await expect(total(page)).toHaveCount(0);
  }
  await open(page, SUMMARY);
  await expect(group(page, "Website").getByTestId("summary-row-billable")).toHaveText("1:00:00");
});

/** Holds the next save until `answer()` lets it go, or refuses it. */
async function holdSave(page: Page) {
  let held!: (route: Route) => void;
  const save = new Promise<Route>((resolve) => (held = resolve));
  await page.route(DETAILED, (route) => (route.request().method() === "POST" ? held(route) : route.fallback()));
  return async (refuse = false) => {
    const route = await save;
    await (refuse ? route.abort() : route.continue());
    await page.unroute(DETAILED);
  };
}

test("amounts: after an edit the row has no amount until the server's is there, and a refused edit brings the old one back", async ({ page, db, workspace }) => {
  await seedWeek(db, workspace);
  await open(page, DETAILED);
  const release = row(page, "Release");
  const billable = release.getByRole("button", { name: "Billable" });

  const refuse = await holdSave(page);
  await billable.click();
  await expect(billable).toHaveAttribute("aria-pressed", "false");
  await expect(amount(release)).toHaveText("");
  await refuse(true);
  await expect(amount(release)).toHaveText("$75.00$50.00/h");

  const answer = await holdSave(page);
  await billable.click();
  await expect(amount(release)).toHaveText("");
  await answer();
  await expect(amount(release)).toHaveText("$0.00");
  await expect(total(page)).toHaveText("$99.99");

  await billable.click();
  await expect(amount(release)).toHaveText("$75.00$50.00/h");
  await release.getByRole("button", { name: /^\d+:\d{2}:\d{2}$/ }).click();
  await page.getByRole("textbox", { name: "Edit duration" }).fill("2:00");
  await page.getByRole("textbox", { name: "Edit duration" }).press("Enter");
  await expect(amount(release)).toHaveText("$100.00$50.00/h");
  await expect(total(page)).toHaveText("$199.99");
});

/** Where the text itself is drawn: it can run out of the box of its button. */
const textBox = (holder: Locator): Promise<Box> =>
  holder.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const { x, y, width, height } = range.getBoundingClientRect();
    return { x, y, width, height };
  });
const overlap = (a: Box, b: Box) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** The largest amounts of a currency with three decimals, beside a small one and the longest project name. */
async function seedWide(db: postgres.Sql, workspace: Workspace) {
  await db`update workspaces set currency = 'KWD' where id = ${workspace.id}`;
  const [long, small] = [await addProject(db, workspace, "Website redesign and ".repeat(5).slice(0, 100)), await addProject(db, workspace, "Small")];
  await addRate(db, workspace, 1_000_000_000, { projectId: long, currency: "KWD" });
  await addRate(db, workspace, 5000, { projectId: small, currency: "KWD" });
  await addEntry(db, workspace, { at: "2026-03-09T09:00:00Z", seconds: 999 * 3600, projectId: long, description: "Everything" });
  await addEntry(db, workspace, { at: "2026-03-10T09:00:00Z", seconds: 3600, projectId: small, description: "Call" });
}

for (const width of [375, 1024, 1280]) {
  test(`amounts: at ${width} the largest amounts fit in both reports, and nothing scrolls sideways`, async ({ page, db, workspace }) => {
    await seedWide(db, workspace);
    await page.setViewportSize({ width, height: 812 });
    for (const [path, card, text] of [
      [SUMMARY, "summary-table", "999,000,000.000"],
      [DETAILED, "detailed-table", "999,000,000.000"],
    ] as const) {
      await open(page, path);
      await expect(page.getByTestId(card).getByText(text).filter({ visible: true }).first()).toBeVisible();
      const outer = await shownBox(page.getByTestId(card));
      for (const shown of await page.getByTestId(card).getByText(text).filter({ visible: true }).all()) {
        const inner = await shownBox(shown);
        expect(inner.x).toBeGreaterThanOrEqual(outer.x);
        expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
      }
      expect(await page.getByTestId(card).locator("[data-slot=table-container]").evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
      if (path === DETAILED) {
        for (const entry of await page.getByTestId("detailed-row").all()) {
          const money = await textBox(amount(entry));
          for (const other of [entry.getByText(/[AP]M – /), entry.getByTestId("entry-duration")]) expect(overlap(money, await textBox(other))).toBe(false);
        }
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBe(0);
    }
  });
}

test("amounts: at 1440 an owner's Detailed is a table whose columns fit, with the user and the amount", async ({ page, db, workspace, addMember }) => {
  await seedWeek(db, workspace);
  await addMember("Alexandria Montgomery");
  await db`update time_entries set duration_seconds = 360000, ended_at = started_at + interval '100 hours' where workspace_id = ${workspace.id} and description = 'Release'`;
  await page.setViewportSize({ width: 1440, height: 800 });
  await open(page, DETAILED);
  await expect(amount(row(page, "Release"))).toHaveText("$5,000.00$50.00/h");
  await expect(row(page, "Release").getByTestId("detailed-user")).toBeVisible();
  expect(await sideways(page)).toBe(0);
});

test("amounts: at 1280 a member, who has no Amount column, keeps the Detailed table, and it fits", async ({ page, db, workspace }) => {
  const long = await addProject(db, workspace, "Website redesign and ".repeat(5).slice(0, 100));
  await addEntry(db, workspace, { at: "2026-03-09T09:00:00Z", seconds: 360_000, projectId: long, description: "A description that is longer than its column by far, so it is cut" });
  await db`update workspace_members set role = 'member' where workspace_id = ${workspace.id} and user_id = ${workspace.userId}`;
  for (const width of [1160, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await open(page, DETAILED);
    await expect(page.getByTestId("detailed-row")).toHaveCSS("display", "table-row");
    expect(await sideways(page)).toBe(0);
  }
});

test("amounts: at 1280 an owner reads the rate and the amount of each entry", async ({ page, db, workspace }) => {
  await seedWeek(db, workspace);
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, DETAILED);
  // By what is drawn: toHaveText also reads a hidden rate.
  expect(await amount(row(page, "Release")).innerText()).toBe("$75.00\n$50.00/h");
  await expect(row(page, "Release").getByText("$50.00/h")).toBeVisible();
  expect(await sideways(page)).toBe(0);
});
