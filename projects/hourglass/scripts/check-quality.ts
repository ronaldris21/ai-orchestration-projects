// pnpm quality — `quality` stage of `pnpm pipeline ci`, right after lint. Counts ESLint complexity, depth, size and
// params warnings (QUALITY=1 switches them on in eslint.config.mjs) and jscpd clones in src/, and fails when any count is
// above quality-baseline.json. `--init` creates the baseline once; `--update` lowers it (refuses a rise); `--record` appends a row to docs/quality-metrics.tsv.
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { PROJECT_ROOT } from "./lib/env";
import { compare, countFindings, improvements, lowered, QUALITY_RULES, type Baseline, type Clone, type Finding, type QualityRule } from "./lib/quality";

const BASELINE = join(PROJECT_ROOT, "quality-baseline.json");
const METRICS = join(PROJECT_ROOT, "docs", "quality-metrics.tsv");
const bin = (name: string) => join(PROJECT_ROOT, "node_modules", ".bin", name);

function fail(message: string): never {
  console.error(`quality: ${message}`);
  process.exit(1);
}

function readFindings(): Finding[] {
  const run = spawnSync(bin("eslint"), ["src", "-f", "json"], {
    cwd: PROJECT_ROOT, env: { ...process.env, QUALITY: "1" }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024,
  });
  let report: { filePath: string; messages: { ruleId: string | null; line: number; message: string }[] }[];
  try {
    report = JSON.parse(run.stdout);
  } catch {
    fail(`eslint produced no JSON (exit ${run.status}): ${run.stderr.slice(-500)}`);
  }
  const rules = new Set<string>(QUALITY_RULES);
  return report.flatMap((r) =>
    r.messages
      .filter((m) => m.ruleId && rules.has(m.ruleId))
      .map((m) => ({ file: relative(PROJECT_ROOT, r.filePath), line: m.line, rule: m.ruleId as QualityRule, message: m.message })),
  );
}

function readClones(): Clone[] {
  const out = mkdtempSync(join(tmpdir(), "jscpd-"));
  try {
    const run = spawnSync(bin("jscpd"), ["src", "--reporters", "json", "--output", out, "--silent", "--ignore", "**/*.test.*,**/*.spec.*"], {
      cwd: PROJECT_ROOT, encoding: "utf8",
    });
    const report = join(out, "jscpd-report.json");
    if (!existsSync(report)) fail(`jscpd wrote no report (exit ${run.status}): ${run.stderr.slice(-500)}`);
    const dups: { lines: number; firstFile: { name: string; start: number }; secondFile: { name: string; start: number } }[] =
      JSON.parse(readFileSync(report, "utf8")).duplicates;
    return dups.map((d) => ({ a: `src/${d.firstFile.name}:${d.firstFile.start}`, b: `src/${d.secondFile.name}:${d.secondFile.start}`, lines: d.lines }));
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

const args = new Set(process.argv.slice(2));
const current = { findings: readFindings(), clones: readClones() };
if (args.has("--init")) {
  if (existsSync(BASELINE)) fail("quality-baseline.json exists. `--init` only creates it; use `--update` to lower it.");
  writeFileSync(BASELINE, `${JSON.stringify({ eslint: countFindings(current.findings), duplication: { clones: current.clones.length } }, null, 2)}\n`);
}
if (!existsSync(BASELINE)) fail("quality-baseline.json is missing. Create it once with `pnpm quality --init`.");
const baseline: Baseline = JSON.parse(readFileSync(BASELINE, "utf8"));
const totals = QUALITY_RULES.map((r) => `${r} ${current.findings.filter((f) => f.rule === r).length}`).join(", ");
const summary = `${totals}, clones ${current.clones.length}`;

if (args.has("--update")) {
  const result = lowered(baseline, current);
  if ("problems" in result) fail(`refusing to raise the baseline:\n${result.problems.join("\n")}`);
  writeFileSync(BASELINE, `${JSON.stringify(result.next, null, 2)}\n`);
  console.log(`quality: baseline written (${summary})`);
}

if (args.has("--record")) {
  const sha = spawnSync("git", ["rev-parse", "--short", "HEAD"], { cwd: PROJECT_ROOT, encoding: "utf8" }).stdout.trim();
  if (!existsSync(METRICS)) writeFileSync(METRICS, `date\tsha\t${QUALITY_RULES.join("\t")}\tclones\n`);
  const counts = QUALITY_RULES.map((r) => current.findings.filter((f) => f.rule === r).length);
  appendFileSync(METRICS, `${new Date().toISOString().slice(0, 10)}\t${sha}\t${counts.join("\t")}\t${current.clones.length}\n`);
  console.log(`quality: metrics row appended to ${relative(PROJECT_ROOT, METRICS)}`);
}

const problems = compare(baseline, current);
if (problems.length) fail(`worse than quality-baseline.json (${summary}):\n${problems.join("\n")}`);
const better = improvements(baseline, current);
const hint = better.length && !args.has("--update") ? ` (${better.length} count(s) below baseline: run \`pnpm quality --update\` to lock them in)` : "";
console.log(`quality ok: ${summary}${hint}`);
