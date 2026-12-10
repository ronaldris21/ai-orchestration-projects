export const QUALITY_RULES = ["complexity", "max-depth", "max-lines-per-function", "max-params"] as const;
export type QualityRule = (typeof QUALITY_RULES)[number];

export type Finding = { file: string; line: number; rule: QualityRule; message: string };
export type Clone = { a: string; b: string; lines: number };
export type Counts = Record<string, Partial<Record<QualityRule, number>>>;
export type Baseline = { eslint: Counts; duplication: { clones: number } };
export type Current = { findings: Finding[]; clones: Clone[] };

export function countFindings(findings: Finding[]): Counts {
  const counts: Counts = {};
  for (const f of findings) {
    const file = (counts[f.file] ??= {});
    file[f.rule] = (file[f.rule] ?? 0) + 1;
  }
  return counts;
}

/** Problems where `current` is worse than `baseline`, each naming file:line. A file or rule missing from the baseline counts as 0. */
export function compare(baseline: Baseline, current: Current): string[] {
  const problems: string[] = [];
  const now = countFindings(current.findings);
  for (const [file, rules] of Object.entries(now)) {
    for (const [rule, n] of Object.entries(rules) as [QualityRule, number][]) {
      const allowed = baseline.eslint[file]?.[rule] ?? 0;
      if (n <= allowed) continue;
      problems.push(`${file}: ${rule} ${n} > baseline ${allowed}`);
      for (const f of current.findings.filter((x) => x.file === file && x.rule === rule)) {
        problems.push(`  ${f.file}:${f.line} ${f.message}`);
      }
    }
  }
  if (current.clones.length > baseline.duplication.clones) {
    problems.push(`duplication: ${current.clones.length} clones > baseline ${baseline.duplication.clones}`);
    for (const c of current.clones) problems.push(`  ${c.a} <-> ${c.b} (${c.lines} lines)`);
  }
  return problems;
}

/** Counts that dropped below the baseline, so the baseline can be lowered with `--update`. */
export function improvements(baseline: Baseline, current: Current): string[] {
  const now = countFindings(current.findings);
  const out: string[] = [];
  for (const [file, rules] of Object.entries(baseline.eslint)) {
    for (const [rule, was] of Object.entries(rules) as [QualityRule, number][]) {
      const n = now[file]?.[rule] ?? 0;
      if (n < was) out.push(`${file}: ${rule} ${was} -> ${n}`);
    }
  }
  if (current.clones.length < baseline.duplication.clones) {
    out.push(`duplication: ${baseline.duplication.clones} -> ${current.clones.length} clones`);
  }
  return out;
}

/** The next baseline. Refuses (returns problems) when any count would rise, so the file can only go down. */
export function lowered(baseline: Baseline, current: Current): { next: Baseline } | { problems: string[] } {
  const problems = compare(baseline, current);
  if (problems.length) return { problems };
  return { next: { eslint: countFindings(current.findings), duplication: { clones: current.clones.length } } };
}

/** Metrics where the branch's baseline is higher than the base branch's, so editing or recreating the file can't hide a rise. */
export function baselineRises(base: Baseline, branch: Baseline): string[] {
  const out: string[] = [];
  for (const [file, rules] of Object.entries(branch.eslint)) {
    for (const [rule, n] of Object.entries(rules) as [QualityRule, number][]) {
      const was = base.eslint[file]?.[rule] ?? 0;
      if (n > was) out.push(`${file}: ${rule} baseline ${n} > base ${was}`);
    }
  }
  if (branch.duplication.clones > base.duplication.clones) {
    out.push(`duplication: baseline ${branch.duplication.clones} clones > base ${base.duplication.clones}`);
  }
  return out;
}

export type SourceFile = { path: string; text: string };

const PAGE = /(^|\/)page\.(?:tsx|jsx|ts|js)$/;
const LOADING = /(^|\/)loading\.(?:tsx|jsx|js)$/;
const REDIRECT_CALL = /\b(?:permanentRedirect|redirect)\s*\(/;
const OPT_OUT = /allow-page-redirect:[ \t]*\S/;

/** Replaces comment text with spaces, so offsets and line numbers stay the same. A `//` right after `:` is a URL, not a comment. */
function blankComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\/|(?<!:)\/\/[^\n]*/g, (m) => m.replace(/[^\n]/g, " "));
}

/**
 * A page.tsx under a loading.tsx (same segment or any ancestor) that calls redirect( streams a 200 with a client-side
 * redirect instead of answering a 307 (CLK-15, CLK-171). Each problem names file:line and the fix. A page opts out with
 * `// allow-page-redirect: <reason>`. Files are paths relative to the project root, using `/`.
 */
export function pageRedirectProblems(files: SourceFile[]): string[] {
  const loadingDirs = files.filter((f) => LOADING.test(f.path)).map((f) => ({ file: f.path, dir: f.path.replace(/loading\.\w+$/, "") }));
  const problems: string[] = [];
  for (const { path, text } of files.filter((f) => PAGE.test(f.path))) {
    const covering = loadingDirs.find((l) => path.startsWith(l.dir));
    const hit = REDIRECT_CALL.exec(blankComments(text));
    if (!covering || !hit || OPT_OUT.test(text)) continue;
    const line = text.slice(0, hit.index).split("\n").length;
    problems.push(`${path}:${line} calls redirect( at page level under ${covering.file}: it streams a 200 with a client-side redirect. Use redirects() in next.config.ts, or add "// allow-page-redirect: <reason>" for a redirect config can't express.`);
  }
  return problems;
}
