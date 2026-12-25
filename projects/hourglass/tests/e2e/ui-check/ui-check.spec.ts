// CLK-311: every seeded calendar entry, and every row of a screen that sums them, is drawn, readable and clickable,
// and every dialog the scenes open fits.
import type { BrowserContext, Page } from "@playwright/test";
import type postgres from "postgres";
import { expect, test, type Workspace } from "../fixtures/account";
import { runPlanted, runScene, type Scene } from "./run-scenes";
import { dialogs, options, projects, type Row, scenes } from "./scenes";
import { checkItems, type Options } from "./ui-check";
import { cases } from "./ui-check.cases";

test.use({ timezoneId: "UTC" });

type Seeded = Scene & { options: Omit<Options, "items"> };

/** Inserts every scene's rows once and returns the scenes with the IDs the database gave them. */
async function seed(db: postgres.Sql, workspace: Workspace): Promise<Seeded[]> {
  const clients = new Map<string, string>();
  const projectIds = new Map<string, string>();
  for (const [name, [client, color]] of Object.entries(projects)) {
    if (!clients.has(client)) clients.set(client, (await db<{ id: string }[]>`insert into clients (workspace_id, name) values (${workspace.id}, ${client}) returning id`)[0]!.id);
    projectIds.set(name, (await db<{ id: string }[]>`insert into projects (workspace_id, client_id, name, color) values (${workspace.id}, ${clients.get(client)!}, ${name}, ${color}) returning id`)[0]!.id);
  }
  const ids = new Map<Row, string>();
  for (const r of new Set(scenes.flatMap((s) => s.rows))) {
    const start = new Date(`${r.day}T${r.time}:00Z`);
    const [made] = await db<{ id: string }[]>`insert into time_entries (workspace_id, user_id, description, project_id, started_at, ended_at, duration_seconds)
      values (${workspace.id}, ${workspace.userId}, ${r.description}, ${r.project ? projectIds.get(r.project)! : null}, ${start}, ${new Date(start.getTime() + r.minutes * 60_000)}, ${r.minutes * 60}) returning id`;
    ids.set(r, made!.id);
  }
  const item = (r: Row) => ({ id: ids.get(r)!, name: r.description, mayGroup: r.mayGroup });
  return scenes.map(({ name, path, rows, own }) =>
    own
      ? { name, path, items: own.items((project) => projectIds.get(project)!), dialogs: [], options: { itemAttr: own.attr } }
      : { name, path, items: rows.map(item), dialogs: dialogs(name, [...rows].sort((a, b) => a.minutes - b.minutes).map(item)), options },
  );
}

/** The proof for a scene with its own rows: its first one, cut short, is reported, and nothing else. */
async function runCut(page: Page, scene: Seeded): Promise<string[]> {
  await page.goto(scene.path);
  await page.waitForLoadState("networkidle");
  await page.locator(`[${scene.options.itemAttr}="${scene.items[0]!.id}"] th`).evaluate((cell) => Object.assign(cell.style, { display: "block", height: "8px", overflow: "hidden" }));
  return checkItems(page, scene.name, { ...scene.options, items: scene.items });
}

/** Runs each job in a page of the context, `lanes` at a time, so their waits overlap. Results keep the order of the jobs. */
async function inPages<T>(context: BrowserContext, lanes: number, jobs: ((page: Page) => Promise<T>)[]): Promise<T[]> {
  const results: T[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: lanes }, async () => {
    const page = await context.newPage();
    while (next < jobs.length) {
      const i = next++;
      results[i] = await jobs[i]!(page);
    }
    await page.close();
  }));
  return results;
}

for (const size of [{ width: 1440, height: 900 }, { width: 375, height: 812 }]) {
  test(`every seeded entry can be found, read and clicked at ${size.width}x${size.height}`, async ({ context, db, workspace }) => {
    const seeded = await seed(db, workspace);
    const sized = (job: (page: Page) => Promise<string[]>) => async (page: Page) => {
      await page.setViewportSize(size);
      return job(page);
    };
    // The scenes only read, each in a week or a view of its own. The first jobs prove the check still looks at the real
    // screen: a box over one entry, or one of My week's rows cut short, is reported, and nothing else.
    const first = seeded[0]!;
    const summed = seeded.find((scene) => scene.name === "my week")!;
    const [planted, cut, ...problems] = await inPages(context, 4, [
      sized((page) => runPlanted(page, first, options)),
      sized((page) => runCut(page, summed)),
      ...seeded.map((scene) => sized((page) => runScene(page, scene, scene.options))),
    ]);
    expect.soft(problems.flat()).toEqual([]);
    expect.soft(cut).toEqual([expect.stringContaining(`: ${summed.items[0]!.name}: text cut by its box`)]);
    expect(planted).toEqual([expect.stringContaining(`: ${first.items[0]!.name}: `)]);
  });
}

test("the check's own cases: each known-bad page fails with its message, each good page passes", async ({ context }) => {
  const results = await inPages(context, 4, cases.map((c) => async (page: Page) => {
    await page.setContent(c.html);
    return c.run(page);
  }));
  cases.forEach((c, i) => expect.soft(results[i], c.name).toEqual(c.expected));
});
