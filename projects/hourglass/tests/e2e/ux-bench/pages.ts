// The Projects, Team and Reports screens: what each one is, who looks at it and what the seed says it must show.
// Each is captured at both viewports and themes. A control a screen needs and does not find makes it "unavailable".
import AxeBuilder from "@axe-core/playwright";
import { chromium, type Browser, type BrowserContextOptions, type Locator, type Page } from "@playwright/test";
import { join } from "node:path";
import postgres from "postgres";
import { browserLaunch } from "../../../scripts/lib/browser";
import { tallyAxe } from "../../../scripts/lib/ux-bench";
import type { PageShot, PagesMetrics } from "../../../scripts/lib/ux-bench-pages";
import { config } from "./config";
import { recordShifts, settle, smallTargets, Unavailable } from "./page";
import { RANGES, seedPages, type PagesSeed } from "./pages-seed";

type Viewport = keyof typeof config.viewports;
export type PageScreen = {
  id: string;
  route: "/projects" | "/team" | "/reports/summary" | "/reports/detailed" | "/reports/weekly";
  query?: string;
  who: keyof PagesSeed["states"];
  before?: (page: Page) => Promise<void>;
  viewports?: Viewport[];
};

const range = ({ from, to }: { from: string; to: string }, rest = "") => `from=${from}&to=${to}${rest}`;

/** The first of these that is visible, tried in order; null when none is. */
export async function firstVisible(...candidates: Locator[]): Promise<Locator | null> {
  for (const candidate of candidates) {
    const visible = candidate.filter({ visible: true }).first();
    if (await visible.count()) return visible;
  }
  return null;
}

export async function needOne(what: string, ...candidates: Locator[]): Promise<Locator> {
  const found = await firstVisible(...candidates);
  if (!found) throw new Unavailable(`no ${what}`);
  return found;
}

export const searchProjects = (page: Page) => needOne("project search field", page.getByLabel("Search projects"), page.getByRole("searchbox"));

async function searchForNothing(page: Page) {
  await (await searchProjects(page)).fill("zzz no such project");
  await page.waitForTimeout(800);
}

async function openCreate(page: Page) {
  await (await needOne("Create project button", page.getByRole("button", { name: /^(create|new|add)( a)? project$/i }), page.getByRole("link", { name: /^(create|new|add)( a)? project$/i }))).click();
  await page.getByRole("dialog").filter({ visible: true }).first().waitFor({ timeout: 3000 }).catch(() => {
    throw new Unavailable("Create project opened no dialog");
  });
}

async function openFilters(page: Page) {
  await (await needOne("Filters button", page.locator('[data-ux="filters-trigger"]'), page.getByRole("button", { name: /^filters\b/i }))).click();
  await page.waitForTimeout(500);
}

export const PAGE_SCREENS: PageScreen[] = [
  { id: "projects-default", route: "/projects", who: "owner" },
  { id: "projects-large", route: "/projects", who: "large" },
  { id: "projects-empty", route: "/projects", who: "empty" },
  { id: "projects-nomatch", route: "/projects", who: "owner", before: searchForNothing },
  { id: "projects-create", route: "/projects", who: "owner", before: openCreate },
  { id: "team-default", route: "/team", who: "owner" },
  { id: "team-member", route: "/team", who: "member" },
  { id: "team-alone", route: "/team", who: "empty" },
  { id: "summary-week", route: "/reports/summary", query: range(RANGES.week), who: "owner" },
  { id: "summary-year", route: "/reports/summary", query: range(RANGES.year), who: "owner" },
  { id: "summary-client-user", route: "/reports/summary", query: range(RANGES.week, "&group=client&sub=user"), who: "owner" },
  { id: "summary-empty", route: "/reports/summary", query: range(RANGES.empty), who: "owner" },
  { id: "detailed-week", route: "/reports/detailed", query: range(RANGES.week), who: "owner" },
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

async function capture(page: Page, screen: PageScreen, key: string, outDir: string): Promise<PageShot> {
  await open(page, screen);
  if (screen.before) {
    await screen.before(page);
    await settle(page);
  }
  const file = `screens/${key.replace("@", "-")}.png`;
  await page.screenshot({ path: join(outDir, file), animations: "disabled", caret: "hide" });
  const { violations } = await new AxeBuilder({ page }).analyze();
  const axe = violations.map((v) => ({ id: v.id, impact: v.impact ?? "minor", nodes: v.nodes.length, targets: v.nodes.slice(0, 3).map((n) => n.target.join(" ")) }));
  return { status: "ok", file, axe, smallTargets: await smallTargets(page) };
}

async function captureAll(browser: Browser, base: BrowserContextOptions, seed: PagesSeed, outDir: string) {
  const shots: Record<string, PageShot> = {};
  const jobs = PAGE_SCREENS.flatMap((screen) => (screen.viewports ?? (Object.keys(config.viewports) as Viewport[])).flatMap((viewport) => config.themes.map((theme) => ({ screen, viewport, theme }))));
  const run = async ({ screen, viewport, theme }: (typeof jobs)[number]) => {
    const key = `${screen.id}@${viewport}-${theme}`;
    const context = await browser.newContext({ ...base, storageState: seed.states[screen.who], viewport: config.viewports[viewport], colorScheme: theme });
    await recordShifts(context);
    try {
      shots[key] = await capture(await context.newPage(), screen, key, outDir);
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
    return { shots, axe: tallyAxe(Object.values(shots).flatMap((s) => (s.axe ? [s.axe] : []))), flows: {} };
  } finally {
    await browser.close();
    await db.end();
  }
}
