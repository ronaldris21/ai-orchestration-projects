// Read-only screenshot sweep of http://localhost:3000 for the 2026-12-10 design gap audit.
// Uses the hg session of run "designer-audit" (cookies only, never printed). Every non-GET request is aborted.
// Run from the project folder after `HG_RUN=designer-audit pnpm hg login <email> --url http://localhost:3000`:
//   node docs/screenshots/audit-2026-12-10/capture.mjs <out-dir> [name-regex]
// PROJECT defaults to the current directory (the main checkout, where .ai-setup/runs/hg/ lives).
import { readFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
const PROJECT = process.env.PROJECT ?? process.cwd();
const { chromium } = createRequire(join(PROJECT, "package.json"))("@playwright/test");

const BASE = "http://localhost:3000";
const OUT = process.argv[2];
const ONLY = process.argv[3] ? new RegExp(process.argv[3]) : null;
mkdirSync(OUT, { recursive: true });
const saved = JSON.parse(readFileSync(join(PROJECT, ".ai-setup/runs/hg/designer-audit.json"), "utf8"));
const exe = `${process.env.HOME}/Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell`;

const VIEWPORTS = { desktop: { width: 1440, height: 800 }, mobile: { width: 375, height: 812 } };
const THEMES = ["light", "dark"];

const authed = [
  ["tracker", "/tracker"],
  ["calendar", "/calendar"],
  ["reports", "/reports"],
  ["reports-summary", "/reports/summary"],
  ["reports-summary-month-client-project", "/reports/summary?from=2026-11-01&to=2026-12-31&group=client&sub=project", "expand"],
  ["reports-summary-empty", "/reports/summary?from=2020-01-01&to=2020-01-07"],
  ["clients", "/clients"],
  ["clients-search-empty", "/clients?q=zzqqxx"],
  ["clients-archived", "/clients?status=archived"],
  ["projects", "/projects"],
  ["projects-search-empty", "/projects?q=zzqqxx"],
  ["tags", "/tags"],
  ["tags-search-empty", "/tags?q=zzqqxx"],
  ["team", "/team"],
  ["settings", "/settings"],
  ["profile", "/profile"],
  ["not-found-app", "/this-page-does-not-exist"],
  ["mobile-nav-open", "/tracker", "nav"],
];
const loadingTargets = [
  ["tracker", "Time tracker", "/tracker"],
  ["calendar", "Calendar", "/calendar"],
  ["reports", "Reports", "/reports"],
  ["clients", "Clients", "/clients"],
  ["projects", "Projects", "/projects"],
  ["tags", "Tags", "/tags"],
  ["team", "Team", "/team"],
  ["settings", "Settings", "/settings"],
];
const anon = [
  ["login", "/login"],
  ["signup", "/signup"],
  ["invite-invalid", "/invite/not-a-real-token"],
  ["welcome-anon", "/welcome"],
  ["not-found-anon", "/this-page-does-not-exist"],
];

const browser = await chromium.launch({ executablePath: exe, headless: true });
const log = [];

async function ctx(theme, vp, withSession) {
  const c = await browser.newContext({
    storageState: withSession ? saved.storage : undefined,
    viewport: VIEWPORTS[vp],
    colorScheme: theme,
    serviceWorkers: "block",
    reducedMotion: "reduce",
  });
  await c.route("**/*", (route) => {
    const r = route.request();
    if (!r.url().startsWith(BASE)) return route.abort();
    if (r.method() !== "GET" && r.method() !== "HEAD") return route.abort();
    return route.continue();
  });
  return c;
}

async function shoot(page, name, full = true) {
  await page.waitForTimeout(400);
  const vp = page.viewportSize();
  if (full) {
    const h = await page.evaluate(() => Math.max(document.documentElement.scrollHeight, ...[...document.querySelectorAll("main, [data-slot=scroll], body *")].filter((e) => { const o = getComputedStyle(e).overflowY; return o === "auto" || o === "scroll"; }).map((e) => e.scrollHeight + e.getBoundingClientRect().top)));
    if (h > vp.height) await page.setViewportSize({ width: vp.width, height: Math.min(Math.ceil(h), 5000) });
    await page.waitForTimeout(200);
  }
  await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: full, animations: "disabled" });
  if (full) await page.setViewportSize(vp);
  log.push(name);
}

for (const vp of Object.keys(VIEWPORTS)) {
  for (const theme of THEMES) {
    const c = await ctx(theme, vp, true);
    const page = await c.newPage();
    for (const [name, path, extra] of authed) {
      if (ONLY && !ONLY.test(name)) continue;
      if (extra === "nav" && vp !== "mobile") continue;
      const res = await page.goto(BASE + path, { waitUntil: "networkidle" });
      if (page.url().includes("/login")) throw new Error("session expired");
      if (extra === "expand") {
        const btn = page.locator('[data-testid="summary-group-row"] button').first();
        if (await btn.count()) await btn.click();
      }
      if (extra === "nav") {
        const open = page.getByRole("button", { name: "Open menu" }).first();
        if (await open.count()) await open.click();
      }
      await shoot(page, `${name}-${theme}-${vp}`);
      log.push(`  status ${res?.status()} ${page.url().replace(BASE, "")}`);
    }
    // Loading skeletons: client navigation with the RSC payload held for 4 s.
    if (!ONLY || ONLY.test("loading")) {
      for (const [name, link, path] of loadingTargets) {
        await page.goto(BASE + (path === "/tracker" ? "/profile" : "/tracker"), { waitUntil: "networkidle" });
        let release;
        const held = new Promise((r) => (release = r));
        await page.route(`**${path}**`, async (route) => {
          if (route.request().headers()["rsc"] === "1") await held;
          await route.continue().catch(() => {});
        });
        if (vp === "mobile") {
          await page.getByRole("button", { name: "Open menu" }).first().click();
          await page.waitForTimeout(300);
        }
        await page.getByRole("link", { name: link, exact: true }).last().click();
        await page.waitForTimeout(900);
        await shoot(page, `loading-${name}-${theme}-${vp}`, false);
        release();
        await page.unroute(`**${path}**`);
        await page.waitForLoadState("networkidle").catch(() => {});
      }
    }
    // Error boundary: src/app/error.tsx replaces the root layout's children, so the shell is gone. A server error can't be
    // forced with GET-only requests on a shared env, so this renders ErrorBoundaryView's exact markup (dev @ 8116659)
    // into the live page with the live CSS and theme class.
    if (!ONLY || ONLY.test("error")) {
      await page.goto(BASE + "/tracker", { waitUntil: "networkidle" });
      await page.evaluate(() => {
        document.body.innerHTML = '<main class="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-3 p-6 text-center"><h1 class="text-xl font-semibold">Something went wrong</h1><p class="text-sm text-muted-foreground">Reference: <code data-testid="error-digest">3141592653</code></p><button data-slot="button" class="group/button inline-flex shrink-0 items-center justify-center rounded-md border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap bg-primary text-primary-foreground hover:bg-primary-hover h-9 gap-1.5 px-3">Try again</button></main>';
      });
      await shoot(page, `error-boundary-reconstructed-${theme}-${vp}`, false);
    }
    await c.close();

    const a = await ctx(theme, vp, false);
    const ap = await a.newPage();
    for (const [name, path] of anon) {
      if (ONLY && !ONLY.test(name)) continue;
      const res = await ap.goto(BASE + path, { waitUntil: "networkidle" });
      await shoot(ap, `${name}-${theme}-${vp}`);
      log.push(`  status ${res?.status()} ${ap.url().replace(BASE, "")}`);
    }
    await a.close();
  }
}
await browser.close();
console.log(log.join("\n"));
