// The pure half of `pnpm ux-bench`: argument parsing, the arithmetic behind each KPI and the report. Nothing here knows
// which product is measured.

export type Impact = "critical" | "serious" | "moderate" | "minor";
export type AxeFinding = { id: string; impact: string; nodes: number; targets?: string[] };
export type AxeTally = { rules: Record<Impact, number>; nodes: Record<Impact, number>; colorContrastNodes: number; ruleIds: string[] };
export type Status = "ok" | "unavailable" | "failed";
export type Fidelity = { passing: number; total: number; unmatched: number };
export type Shot = { status: Status; reason?: string; file?: string; smallTargets?: number; hiddenText?: { texts: number; cut: number; covered: string[] }; axe?: AxeFinding[]; blocks?: Fidelity | null };
export type Flow = { title: string; status: Status; reason?: string; clicks?: number; tabs?: number; video?: string; gif?: string };
export type StyleCounts = { fontSizes: number; textColors: number; backgroundColors: number };

export type Metrics = {
  label: string;
  capturedAt: string;
  build: { stale: boolean };
  axe: AxeTally;
  smallTargets: { desktop: number | null; mobile: number | null };
  utilizationPct: { week: number | null; day: number | null; toolbarFound: boolean };
  styles: Record<string, StyleCounts>;
  cls: { load: number | null; f1: number | null };
  pickerVisibleMs: number | null;
  f5TabPresses: number | null;
  /** Entry blocks drawn within 2 px of their start and duration, over every shot that measured them. */
  blockFidelity: Fidelity | null;
  /** Non-zero margins, paddings and gaps, and how many are multiples of 4 px. */
  spacing4px: { onGrid: number; total: number } | null;
  /** Transition and animation durations from computed styles: milliseconds to the number of elements using them. */
  motionMs: Record<string, number> | null;
  alignmentShare: "todo";
  clicks: Record<string, number | null>;
  firstLoadJs: { kb: number; gzipKb: number } | null;
  newRuntimeDependencies: string[];
  flows: Record<string, Flow>;
  shots: Record<string, Shot>;
};

export type BenchArgs = { label: string; out: string; reportOnly: boolean; only?: "calendar" | "pages" };

export function parseBenchArgs(argv: string[]): BenchArgs {
  const values: { label?: string; out?: string; only?: string } = {};
  let reportOnly = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--report-only") reportOnly = true;
    else if (arg === "--label" || arg === "--out" || arg === "--only") {
      const value = argv[++i];
      if (!value || value.startsWith("--")) throw new Error(`${arg} needs a value`);
      values[arg.slice(2) as keyof typeof values] = value;
    } else throw new Error(`unknown argument ${arg}: use --label <name>, --out <dir>, --only calendar|pages, --report-only`);
  }
  const label = values.label ?? "local";
  if (!/^[\w][\w.-]*$/.test(label)) throw new Error(`--label must be a plain name, got ${label}`);
  const { only } = values;
  if (only !== undefined && only !== "calendar" && only !== "pages") throw new Error(`--only must be calendar or pages, got ${only}`);
  return { label, out: values.out ?? `docs/ux-bench/${label}`, reportOnly, ...(only && { only }) };
}

export function median(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export type LayoutShift = { startTime: number; value: number; hadRecentInput: boolean };

/** Cumulative Layout Shift as web.dev defines it: the largest window of shifts under 1 s apart and 5 s long. */
export function cls(shifts: LayoutShift[]): number {
  let worst = 0;
  let sum = 0;
  let first = 0;
  let previous = -Infinity;
  for (const shift of shifts.filter((s) => !s.hadRecentInput)) {
    if (shift.startTime - previous >= 1000 || shift.startTime - first >= 5000) {
      sum = 0;
      first = shift.startTime;
    }
    previous = shift.startTime;
    sum += shift.value;
    worst = Math.max(worst, sum);
  }
  return worst;
}

export type Box = { x: number; y: number; width: number; height: number };

/** The area the boxes cover inside the viewport, an overlap counted once. */
export function unionArea(boxes: Box[], viewport: { width: number; height: number }): number {
  const clipped = boxes
    .map((b) => ({ left: Math.max(0, b.x), top: Math.max(0, b.y), right: Math.min(viewport.width, b.x + b.width), bottom: Math.min(viewport.height, b.y + b.height) }))
    .filter((b) => b.right > b.left && b.bottom > b.top);
  const edges = [...new Set(clipped.flatMap((b) => [b.left, b.right]))].sort((a, b) => a - b);
  let area = 0;
  for (let i = 0; i + 1 < edges.length; i++) {
    const spans = clipped.filter((b) => b.left <= edges[i]! && b.right >= edges[i + 1]!).sort((a, b) => a.top - b.top);
    let covered = 0;
    let reached = 0;
    for (const s of spans) {
      covered += Math.max(0, s.bottom - Math.max(s.top, reached));
      reached = Math.max(reached, s.bottom);
    }
    area += covered * (edges[i + 1]! - edges[i]!);
  }
  return area;
}

export type DrawnBlock = { label: string; top: number; height: number };
/** `start` is the minute of the day; `label` is text that only this entry's blocks hold. */
export type TimedEntry = { label: string; start: number; minutes: number };

/** An entry's part of each day it touches. */
const daySegments = (e: TimedEntry): TimedEntry[] =>
  e.start + e.minutes <= 1440 ? [e] : [{ ...e, minutes: 1440 - e.start }, { ...e, start: 0, minutes: e.start + e.minutes - 1440 }];

/**
 * Which blocks sit where their entry's times put them, within 2 px. The scale comes from the blocks themselves (the median
 * slope between tops), so it holds at any zoom; `minPx` is the height a short entry may be drawn at.
 */
export function blockFidelity(blocks: DrawnBlock[], entries: TimedEntry[], minPx: number): Fidelity | null {
  const matched = blocks.flatMap((block) => {
    const entry = entries.find((e) => block.label.includes(e.label));
    return entry ? [{ block, segments: daySegments(entry) }] : [];
  });
  const whole = matched.filter((m) => m.segments.length === 1).map((m) => ({ top: m.block.top, start: m.segments[0]!.start }));
  const slopes = whole.flatMap((a) => whole.filter((b) => b.start - a.start >= 60).map((b) => (b.top - a.top) / (b.start - a.start)));
  if (!slopes.length) return null;
  const perMinute = median(slopes);
  const midnight = median(whole.map((w) => w.top - w.start * perMinute));
  const fits = (block: DrawnBlock, s: TimedEntry) =>
    Math.abs(block.top - (midnight + s.start * perMinute)) <= 2 && Math.abs(block.height - Math.max(minPx, s.minutes * perMinute)) <= 2;
  const passing = matched.filter((m) => m.segments.some((s) => fits(m.block, s))).length;
  return { passing, total: matched.length, unmatched: blocks.length - matched.length };
}

const noImpact = (): Record<Impact, number> => ({ critical: 0, serious: 0, moderate: 0, minor: 0 });

/** Over several captures: each rule once in `rules`, every failing node of every capture in `nodes`. */
export function tallyAxe(captures: AxeFinding[][]): AxeTally {
  const tally: AxeTally = { rules: noImpact(), nodes: noImpact(), colorContrastNodes: 0, ruleIds: [] };
  for (const finding of captures.flat()) {
    const impact = (finding.impact in tally.rules ? finding.impact : "minor") as Impact;
    if (!tally.ruleIds.includes(finding.id)) {
      tally.ruleIds.push(finding.id);
      tally.rules[impact] += 1;
    }
    tally.nodes[impact] += finding.nodes;
    if (finding.id === "color-contrast") tally.colorContrastNodes += finding.nodes;
  }
  tally.ruleIds.sort();
  return tally;
}

export function newDependencies(basePackageJson: string, headPackageJson: string): string[] {
  const names = (json: string) => Object.keys((JSON.parse(json) as { dependencies?: Record<string, string> }).dependencies ?? {});
  const base = new Set(names(basePackageJson));
  return names(headPackageJson).filter((name) => !base.has(name));
}

export function rawUrl(remote: string, sha: string, path: string): string {
  const repo = /github\.com[:/](.+?)(?:\.git)?\/?$/.exec(remote.trim())?.[1];
  if (!repo) throw new Error(`origin is not a GitHub repository: ${remote}`);
  return `https://github.com/${repo}/blob/${sha}/${path.split("/").map(encodeURIComponent).join("/")}?raw=true`;
}

const shown = (value: number | string | null | undefined) => (value === null || value === undefined ? "n/a" : String(value));
const counts = (c: Record<Impact, number>) => `${c.critical} / ${c.serious} / ${c.moderate} / ${c.minor}`;
const ratio = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 1000 : 0);
const why = (item: { status: Status; reason?: string }) => `${item.status}${item.reason ? ` (${item.reason})` : ""}`;

function metricsTable(m: Metrics): string {
  const styles = Object.entries(m.styles).map(([theme, s]) => `${theme} ${s.fontSizes} / ${s.textColors} / ${s.backgroundColors}`);
  const rows: [string, string][] = [
    ["axe rules violated (critical / serious / moderate / minor)", counts(m.axe.rules)],
    ["axe failing nodes (critical / serious / moderate / minor)", counts(m.axe.nodes)],
    ["Color-contrast failing nodes", shown(m.axe.colorContrastNodes)],
    ["Targets under 24x24 px, week view (1440 / 375)", `${shown(m.smallTargets.desktop)} / ${shown(m.smallTargets.mobile)}`],
    ["Content utilization at 1440x900, % (week / day)", `${shown(m.utilizationPct.week)} / ${shown(m.utilizationPct.day)}${m.utilizationPct.toolbarFound ? "" : " (no toolbar box found)"}`],
    ["Distinct font sizes / text colors / background colors", styles.join(", ") || "n/a"],
    ["CLS (load / F1)", `${shown(m.cls.load)} / ${shown(m.cls.f1)}`],
    ["Time to open the picker (ms, median of 5)", shown(m.pickerVisibleMs)],
    ["Tab presses to complete F5", shown(m.f5TabPresses)],
    ["Clicks to complete F1 to F4", Object.entries(m.clicks).map(([id, n]) => `${id} ${shown(n)}`).join(", ")],
    ["Block fidelity, blocks within 2 px", m.blockFidelity ? `${m.blockFidelity.passing} of ${m.blockFidelity.total} (${ratio(m.blockFidelity.passing, m.blockFidelity.total)})` : "n/a"],
    ["Spacing values on the 4 px grid", m.spacing4px ? `${ratio(m.spacing4px.onGrid, m.spacing4px.total)} (${m.spacing4px.onGrid} of ${m.spacing4px.total})` : "n/a"],
    ["Motion durations in use (ms x elements)", m.motionMs ? Object.entries(m.motionMs).map(([ms, n]) => `${ms} x ${n}`).join(", ") || "none" : "n/a"],
    ["Alignment share", m.alignmentShare],
    ["Calendar first-load JS, KB (raw / gzip)", m.firstLoadJs ? `${m.firstLoadJs.kb} / ${m.firstLoadJs.gzipKb}` : "n/a"],
    ["New runtime dependencies", m.newRuntimeDependencies.length ? `${m.newRuntimeDependencies.length}: ${m.newRuntimeDependencies.join(", ")}` : "0"],
  ];
  return ["| KPI | Value |", "|---|---|", ...rows.map(([k, v]) => `| ${k} | ${v} |`)].join("\n");
}

/** One row per screen, one column per viewport and theme. */
export function screenSection(m: Pick<Metrics, "shots">, url: (file: string) => string): string {
  const screens = new Map<string, [string, Shot][]>();
  for (const [key, shot] of Object.entries(m.shots)) {
    const [screen, variant] = key.split("@") as [string, string];
    screens.set(screen, [...(screens.get(screen) ?? []), [variant, shot]]);
  }
  const out: string[] = [];
  for (const [screen, shots] of screens) {
    const taken = shots.filter(([, s]) => s.file);
    const missing = shots.filter(([, s]) => !s.file);
    if (missing.length) out.push(`- ${screen}: ${why(missing[0]![1])}${taken.length ? ` for ${missing.map(([v]) => v).join(", ")}` : ""}`);
    if (!taken.length) continue;
    const head = taken.map(([v]) => `<th>${v}</th>`).join("");
    const body = taken.map(([v, s]) => `<td><a href="${url(s.file!)}"><img src="${url(s.file!)}" alt="${screen} ${v}" width="${v.startsWith("mobile") ? 140 : 320}"></a></td>`).join("");
    out.push(`\n<details><summary>${screen}</summary>\n\n<table><tr>${head}</tr><tr>${body}</tr></table>\n\n</details>\n`);
  }
  return out.join("\n");
}

export function flowSection(m: Pick<Metrics, "flows">, url: (file: string) => string): string {
  return Object.entries(m.flows)
    .map(([id, f]) => {
      const lines = [`- ${id} ${f.title}: ${why(f)}${f.video ? ` · [mp4](${url(f.video)})` : ""}`];
      if (f.gif) lines.push(`\n![${id} ${f.title}](${url(f.gif)})\n`);
      return lines.join("\n");
    })
    .join("\n");
}

/** The PR-body snippet. `url` turns a path inside the output folder into a link pinned to a commit. */
export function renderReport(m: Metrics, url: (file: string) => string): string {
  const stale = m.build.stale ? "\n> Warning: the build was older than the sources; these numbers may not describe this commit.\n" : "";
  return [`## ux-bench: ${m.label}`, stale, metricsTable(m), "", "### Flows", flowSection(m, url), "", "### Screens", screenSection(m, url), ""].join("\n");
}
