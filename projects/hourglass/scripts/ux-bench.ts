// pnpm ux-bench [--label <name>] [--out <dir>] [--only calendar|pages] — captures the screens, flows and KPIs of the production build against a
// throwaway database and writes them, with metrics.json and report.md, to docs/ux-bench/<label>. What to capture is in
// tests/e2e/ux-bench/config.ts (calendar) and pages.ts (Projects, Team, Reports). `--report-only` rewrites report.md alone, so that after committing the captures its links
// point at the commit that holds them.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { FFMPEG, standInForPlaywrightFfmpeg } from "../tests/e2e/ux-bench/media";
import { registerCleanup } from "./lib/cleanup";
import { createMigratedThrowawayDb } from "./lib/db";
import { CI_E2E_SERVER } from "./lib/e2e-server";
import { PROJECT_ROOT } from "./lib/env";
import { STANDALONE_SERVER, startStandalone } from "./lib/server";
import { type Metrics, newDependencies, parseBenchArgs, rawUrl } from "./lib/ux-bench";
import { renderRun, type RunMetrics } from "./lib/ux-bench-pages";

const BASE_REF = "origin/dev";

function git(...args: string[]): string {
  const run = spawnSync("git", args, { cwd: PROJECT_ROOT, encoding: "utf8" });
  if (run.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${run.stderr}`);
  return run.stdout.trim();
}

function writeReport(outDir: string, metrics: RunMetrics) {
  const inRepo = `${git("rev-parse", "--show-prefix")}${relative(PROJECT_ROOT, outDir)}`;
  const committed = git("log", "-1", "--format=%H", "--", outDir, `:(exclude)${join(outDir, "report.md")}`);
  const pending = git("status", "--porcelain", "--", outDir, `:(exclude)${join(outDir, "report.md")}`);
  if (pending || !committed) console.log("ux-bench: commit the captures, then run again with --report-only to pin report.md to them");
  const sha = committed || git("rev-parse", "HEAD");
  const remote = git("remote", "get-url", "origin");
  writeFileSync(join(outDir, "report.md"), renderRun(metrics, (file) => rawUrl(remote, sha, `${inRepo}/${file}`)));
}

/** A route's first-load JavaScript, from what `next build` recorded. */
function firstLoadJs(route: string): Metrics["firstLoadJs"] {
  const stats = join(PROJECT_ROOT, ".next", "diagnostics", "route-bundle-stats.json");
  if (!existsSync(stats)) return null;
  const found = (JSON.parse(readFileSync(stats, "utf8")) as { route: string; firstLoadChunkPaths: string[] }[]).find((r) => r.route === route);
  if (!found) return null;
  const chunks = found.firstLoadChunkPaths.map((p) => readFileSync(join(PROJECT_ROOT, p)));
  const kb = (bytes: number) => Math.round((bytes / 1024) * 10) / 10;
  return { kb: kb(chunks.reduce((n, c) => n + c.length, 0)), gzipKb: kb(chunks.reduce((n, c) => n + gzipSync(c).length, 0)) };
}

function buildIsStale(): boolean {
  const built = statSync(STANDALONE_SERVER).mtimeMs;
  const src = join(PROJECT_ROOT, "src");
  return readdirSync(src, { recursive: true, encoding: "utf8" }).some((file) => statSync(join(src, file)).mtimeMs > built);
}

const args = parseBenchArgs(process.argv.slice(2));
const outDir = resolve(PROJECT_ROOT, args.out);
// report.md links its images at a commit, so they have to be in the repository.
if (relative(PROJECT_ROOT, outDir).startsWith("..")) throw new Error(`--out must be inside ${PROJECT_ROOT}`);
const metricsFile = join(outDir, "metrics.json");

if (args.reportOnly) {
  writeReport(outDir, JSON.parse(readFileSync(metricsFile, "utf8")) as RunMetrics);
  process.exit(0);
}

if (spawnSync(FFMPEG, ["-version"]).status !== 0) throw new Error("ffmpeg not found: install it (brew install ffmpeg-full)");
if (!existsSync(STANDALONE_SERVER)) {
  const build = spawnSync("pnpm", ["build"], { cwd: PROJECT_ROOT, stdio: "inherit" });
  if (build.status !== 0) process.exit(build.status ?? 1);
}
const stale = buildIsStale();
if (stale) console.log("ux-bench: WARNING src/ is newer than the build; run `pnpm build` to measure the current code");

for (const dir of ["screens", "flows"]) {
  rmSync(join(outDir, dir), { recursive: true, force: true });
  mkdirSync(join(outDir, dir), { recursive: true });
}

// Imported only now: Playwright reads where its browsers live when it loads.
const removeStandIn = standInForPlaywrightFfmpeg();
registerCleanup(async () => removeStandIn());
const { config } = await import("../tests/e2e/ux-bench/config");
const { runBench } = await import("../tests/e2e/ux-bench/bench");
const { PAGE_SCREENS, runPages } = await import("../tests/e2e/ux-bench/pages");

const db = await createMigratedThrowawayDb("ci");
let broken: string[] = [];
try {
  const server = await startStandalone({ databaseUrl: db.url, ...CI_E2E_SERVER, quiet: true });
  try {
    // The calendar first: its workspace is then captured before the pages' data exists.
    const captured = args.only === "pages" ? undefined : await runBench(server.url, db.url, outDir);
    const pages = args.only === "calendar" ? undefined : await runPages(server.url, db.url, outDir);
    const metrics: RunMetrics = {
      label: args.label,
      capturedAt: new Date().toISOString(),
      build: { stale },
      newRuntimeDependencies: newDependencies(git("show", `${BASE_REF}:./package.json`), readFileSync(join(PROJECT_ROOT, "package.json"), "utf8")),
      ...(captured && { firstLoadJs: firstLoadJs(config.calendarRoute), ...captured }),
      ...(pages && { pages: { ...pages, firstLoadJs: Object.fromEntries(PAGE_SCREENS.map(({ route }) => [route, firstLoadJs(route)])) } }),
    };
    writeFileSync(metricsFile, `${JSON.stringify(metrics, null, 2)}\n`);
    writeReport(outDir, metrics);
    broken = Object.entries({ ...metrics.shots, ...metrics.pages?.shots }).filter(([, shot]) => shot.status === "failed").map(([key]) => key);
    console.log(`ux-bench: wrote ${args.out}`);
  } finally {
    await server.stop();
  }
} finally {
  await db.drop();
  removeStandIn();
}
// A screen that failed (not one that is unavailable) is missing from the totals, so the run is not a result.
if (broken.length) console.error(`ux-bench: ${broken.length} shot(s) failed, the KPIs are incomplete: ${broken.join(", ")}`);
process.exit(broken.length ? 1 : 0);
