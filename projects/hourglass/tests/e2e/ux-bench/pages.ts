// The Projects, Team and Reports screens: what each one is, who looks at it and what the seed says it must show.
// Each is captured at both viewports and themes. A control a screen needs and does not find makes it "unavailable".
import AxeBuilder from "@axe-core/playwright";
import { chromium, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";
import { join } from "node:path";
import postgres from "postgres";
import { browserLaunch } from "../../../scripts/lib/browser";
import { cls, tallyAxe } from "../../../scripts/lib/ux-bench";
import { judgeCoverage, type PageShot, type PagesMetrics } from "../../../scripts/lib/ux-bench-pages";
import { config } from "./config";
import { recordShifts, settle, shifts, smallTargets, styleCounts, Unavailable } from "./page";
import { createProject, needOne, searchProjects } from "./pages-controls";
import { recordPageFlows } from "./pages-flows";
import { coverage, layout, type Expected } from "./pages-measures";
import { RANGES, seedPages, type PagesSeed } from "./pages-seed";

type Viewport = keyof typeof config.viewports;
export type PageScreen = {
  id: string;
  route: "/projects" | "/team" | "/reports/summary" | "/reports/detailed" | "/reports/weekly";
  query?: string;
  who: keyof PagesSeed["states"];
  before?: (page: Page) => Promise<void>;
  viewports?: Viewport[];
  /** What the seed says the page lists. Screens that list no such item (reports by group, empty states) have none. */
  expect?: (seed: PagesSeed) => Expected[];
};

const range = ({ from, to }: { from: string; to: string }, rest = "") => `from=${from}&to=${to}${rest}`;

async function searchForNothing(page: Page) {
  await (await searchProjects(page)).fill("zzz no such project");
  await page.waitForTimeout(800);
}

async function openCreate(page: Page) {
  await (await createProject(page)).click();
  await page.getByRole("dialog").filter({ visible: true }).first().waitFor({ timeout: 3000 }).catch(() => {
    throw new Unavailable("Create project opened no dialog");
  });
}

async function openFilters(page: Page) {
  await (await needOne("Filters button", page.locator('[data-ux="filters-trigger"]'), page.getByRole("button", { name: /^filters\b/i }))).click();
  await page.waitForTimeout(500);
}

const rowsOf = (row: Expected["row"], items: { id: string; label: string }[]): Expected[] => items.map(({ id, label }) => ({ id, label, row }));

export const PAGE_SCREENS: PageScreen[] = [
  { id: "projects-default", route: "/projects", who: "owner", expect: ({ main }) => rowsOf("project-row", main.projects.filter((p) => !p.archived)) },
  { id: "projects-large", route: "/projects", who: "large", expect: ({ large }) => rowsOf("project-row", large.projects) },
  { id: "projects-empty", route: "/projects", who: "empty" },
  { id: "projects-nomatch", route: "/projects", who: "owner", before: searchForNothing },
  { id: "projects-create", route: "/projects", who: "owner", before: openCreate },
  { id: "team-default", route: "/team", who: "owner", expect: ({ main }) => [...rowsOf("member-row", main.members), ...rowsOf("invite-row", main.invites)] },
  { id: "team-member", route: "/team", who: "member", expect: ({ main }) => rowsOf("member-row", main.members) },
  { id: "team-alone", route: "/team", who: "empty", expect: ({ empty }) => rowsOf("member-row", empty.members) },
  { id: "summary-week", route: "/reports/summary", query: range(RANGES.week), who: "owner" },
  { id: "summary-year", route: "/reports/summary", query: range(RANGES.year), who: "owner" },
  { id: "summary-client-user", route: "/reports/summary", query: range(RANGES.week, "&group=client&sub=user"), who: "owner" },
  { id: "summary-empty", route: "/reports/summary", query: range(RANGES.empty), who: "owner" },
  { id: "detailed-week", route: "/reports/detailed", query: range(RANGES.week), who: "owner", expect: ({ main }) => rowsOf("detailed-row", main.weekEntries) },
  { id: "weekly-week", route: "/reports/weekly", query: range(RANGES.week), who: "owner" },
  { id: "summary-filters", route: "/reports/summary", query: range(RANGES.week), who: "owner", before: openFilters, viewports: ["mobile"] },
];

export const pathOf = (screen: Pick<PageScreen, "route" | "query">) => (screen.query ? `${screen.route}?${screen.query}` : screen.route);

/** Fails the screen when the app sent the browser elsewhere, such as to the login page. */
export async function open(page: Page, screen: Pick<PageScreen, "route" | "query">) {
  await page.goto(pathOf(screen));
  await settle(page);
  const at = new URL(page.url()).pathname;
  if (at !== screen.route) throw new Error(`asked for ${screen.route}, got ${at}`);
}

const SHOTS_AT_ONCE = 4;

/** The whole of a page whose content scrolls inside the shell, taken by making the window that tall. */
async function fullShot(page: Page, file: string, outDir: string) {
  const size = page.viewportSize()!;
  const hidden = await page.evaluate(() => {
    const main = document.querySelector("main");
    return main ? main.scrollHeight - main.clientHeight : 0;
  });
  if (hidden <= 8) return undefined;
  await page.setViewportSize({ width: size.width, height: size.height + hidden });
  await page.screenshot({ path: join(outDir, file), animations: "disabled", caret: "hide" });
  await page.setViewportSize(size);
  return file;
}

async function capture(page: Page, screen: PageScreen, key: string, seed: PagesSeed, outDir: string): Promise<PageShot> {
  await open(page, screen);
  await page.waitForTimeout(500);
  const loadShift = cls(await shifts(page));
  if (screen.before) {
    await screen.before(page);
    await settle(page);
  }
  const file = `screens/${key.replace("@", "-")}.png`;
  await page.screenshot({ path: join(outDir, file), animations: "disabled", caret: "hide" });
  const { violations } = await new AxeBuilder({ page }).analyze();
  const axe = violations.map((v) => ({ id: v.id, impact: v.impact ?? "minor", nodes: v.nodes.length, targets: v.nodes.slice(0, 3).map((n) => n.target.join(" ")) }));
  const { fontSizes, textColors } = await styleCounts(page);
  const shot: PageShot = { status: "ok", file, axe, smallTargets: await smallTargets(page), measures: { ...(await layout(page)), fontSizes, textColors, cls: loadShift } };
  if (key.endsWith("-light")) shot.full = await fullShot(page, file.replace(/\.png$/, "-full.png"), outDir);
  // Last: it scrolls the page to each item.
  if (!screen.expect) return shot;
  const { checks, pages } = await coverage(page, screen.expect(seed));
  shot.coverage = judgeCoverage(checks, pages);
  if (!shot.coverage.expected || !shot.coverage.found) Object.assign(shot, { status: "failed", reason: `found ${shot.coverage.found} of ${shot.coverage.expected} expected items` });
  return shot;
}

async function captureAll(browser: Browser, base: BrowserContextOptions, seed: PagesSeed, outDir: string) {
  const shots: Record<string, PageShot> = {};
  const jobs = PAGE_SCREENS.flatMap((screen) => (screen.viewports ?? (Object.keys(config.viewports) as Viewport[])).flatMap((viewport) => config.themes.map((theme) => ({ screen, viewport, theme }))));
  const run = async ({ screen, viewport, theme }: (typeof jobs)[number]) => {
    const key = `${screen.id}@${viewport}-${theme}`;
    const context = await browser.newContext({ ...base, storageState: seed.states[screen.who], viewport: config.viewports[viewport], colorScheme: theme });
    await recordShifts(context);
    // tsx wraps a named function in a helper, which the functions of pages-measures.ts need in the page too.
    await context.addInitScript("globalThis.__name = (fn) => fn");
    try {
      shots[key] = await capture(await context.newPage(), screen, key, seed, outDir);
    } catch (err) {
      shots[key] = { status: err instanceof Unavailable ? "unavailable" : "failed", reason: (err as Error).message.split("\n")[0] };
    } finally {
      await context.close();
    }
    console.log(`ux-bench: ${key} ${shots[key]!.status}${shots[key]!.reason ? ` (${shots[key]!.reason})` : ""}`);
  };
  const queue = [...jobs];
  await Promise.all(Array.from({ length: SHOTS_AT_ONCE }, async () => {
    for (let job = queue.shift(); job; job = queue.shift()) await run(job);
  }));
  // In the screens' own order, whichever finished first.
  return Object.fromEntries(jobs.map(({ screen, viewport, theme }) => `${screen.id}@${viewport}-${theme}`).map((key) => [key, shots[key]!]));
}

export async function runPages(baseURL: string, databaseUrl: string, outDir: string): Promise<Omit<PagesMetrics, "firstLoadJs">> {
  const db = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  const { channel, launchOptions } = browserLaunch();
  const browser = await chromium.launch({ channel, ...launchOptions });
  try {
    const base: BrowserContextOptions = { baseURL, locale: "en-US", timezoneId: config.timezone, deviceScaleFactor: 1, reducedMotion: "reduce" };
    const seed = await seedPages(browser, base, db);
    const shots = await captureAll(browser, base, seed, outDir);
    // Flows last: they add a project and an invite and change a role.
    const flows = await recordPageFlows(browser, { ...base, storageState: seed.states.owner, permissions: ["clipboard-read", "clipboard-write"] }, seed, db, outDir);
    return { shots, axe: tallyAxe(Object.values(shots).flatMap((s) => (s.axe ? [s.axe] : []))), flows };
  } finally {
    await browser.close();
    await db.end();
  }
}
