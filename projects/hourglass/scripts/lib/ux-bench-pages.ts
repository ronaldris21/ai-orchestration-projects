// The pure half of the Projects, Team and Reports captures: their shape in metrics.json and their part of report.md.
import { type AxeTally, type Box, type Flow, flowSection, type Metrics, renderReport, screenSection, type Shot, unionArea } from "./ux-bench";

export type { Box };

/** Positions in px from the top of the window as the page loads; null when the page has no such thing. */
export type Layout = {
  dataTop: number | null;
  headerTop: number | null;
  firstRowTop: number | null;
  totalTop: number | null;
  totalShown: boolean | null;
  dataSharePct: number;
  stickingOut: { count: number; items: string[] };
};
export type PageMeasures = Layout & { fontSizes: number; textColors: number; cls: number };

/** One expected item as the page drew it. `shortened` is an ellipsis or a line clamp; `blocked` names controls a click misses. */
export type ItemCheck = { label: string; found: boolean; cut: boolean; covered: boolean; shortened: boolean; blocked: string[] };
export type Coverage = { expected: number; found: number; readable: number; clickable: number; shortened: number; pages: number; ok: boolean; problems: string[] };

export type PageShot = Shot & { full?: string; measures?: PageMeasures; coverage?: Coverage };

/** Expecting nothing, or finding nothing, is a failure: a check that looked at no item proves nothing. */
export function judgeCoverage(checks: ItemCheck[], pages = 1): Coverage {
  const found = checks.filter((c) => c.found);
  const readable = found.filter((c) => !c.cut && !c.covered);
  const clickable = found.filter((c) => !c.covered && !c.blocked.length);
  const problems = checks.flatMap((c) => {
    const what = c.found ? [c.cut && "cut off", c.covered && "covered", c.blocked.length > 0 && `can't click ${c.blocked.join(", ")}`].filter(Boolean) : ["not found"];
    return what.length ? [`${c.label}: ${what.join("; ")}`] : [];
  });
  const ok = checks.length > 0 && found.length === checks.length && readable.length === checks.length && clickable.length === checks.length;
  return { expected: checks.length, found: found.length, readable: readable.length, clickable: clickable.length, shortened: found.filter((c) => c.shortened).length, pages, ok, problems };
}

/** The part of the first screen the data boxes cover, in percent. */
export function dataShare(boxes: Box[], viewport: { width: number; height: number }): number {
  return Math.round((unionArea(boxes, viewport) / (viewport.width * viewport.height)) * 1000) / 10;
}
export type PagesMetrics = {
  shots: Record<string, PageShot>;
  axe: AxeTally;
  flows: Record<string, Flow>;
  firstLoadJs: Record<string, Metrics["firstLoadJs"]>;
};

/** One run's metrics.json: the calendar's numbers, the pages', or both. */
export type RunMetrics = Pick<Metrics, "label" | "capturedAt" | "build" | "newRuntimeDependencies"> & Partial<Metrics> & { pages?: PagesMetrics };

const SECTIONS: [title: string, prefix: string][] = [
  ["Projects (/projects)", "projects-"],
  ["Team (/team)", "team-"],
  ["Summary report (/reports/summary)", "summary-"],
  ["Detailed report (/reports/detailed)", "detailed-"],
  ["Weekly report (/reports/weekly)", "weekly-"],
];

const px = (n: number | null) => (n === null ? "-" : String(n));

/** The measures of each screen at both widths, light theme, then what is wrong on it. */
function measuresTable(shots: [string, PageShot][], url: (file: string) => string): string {
  const rows: string[] = [];
  const problems: string[] = [];
  for (const [key, { measures: m, coverage: c, full, smallTargets, status, reason }] of shots) {
    if (!key.endsWith("-light")) continue;
    const at = key.replace("-light", "");
    if (status === "failed") problems.push(`- ${at}: FAILED (${reason})`);
    if (!m) continue;
    const items = c ? `${c.found} / ${c.readable} / ${c.clickable} of ${c.expected}${c.shortened ? ` (${c.shortened} shortened)` : ""}` : "-";
    const total = m.totalTop === null ? "-" : `${m.totalTop}${m.totalShown ? "" : " (below the fold)"}`;
    rows.push(`| ${at}${full ? ` ([full](${url(full)}))` : ""} | ${px(m.headerTop)} | ${px(m.firstRowTop)} | ${total} | ${m.dataSharePct} | ${m.stickingOut.count} | ${smallTargets} | ${m.fontSizes} / ${m.textColors} | ${Math.round(m.cls * 1000) / 1000} | ${items} |`);
    if (m.stickingOut.count) problems.push(`- ${at} sticks out: ${m.stickingOut.items.join(" · ")}`);
    if (c?.problems.length) problems.push(`- ${at} items: ${c.problems.slice(0, 5).join(" · ")}${c.problems.length > 5 ? ` and ${c.problems.length - 5} more` : ""}`);
  }
  const head = ["| screen@width | header top | first row top | total top | data % of screen | sticking out | targets < 24 | font sizes / text colors | CLS | found / readable / clickable |", "|---|---|---|---|---|---|---|---|---|---|"];
  return [...(rows.length ? [...head, ...rows] : []), "", ...problems].join("\n");
}

function pagesReport(pages: PagesMetrics, url: (file: string) => string): string {
  const out = SECTIONS.flatMap(([title, prefix]) => {
    const shots = Object.fromEntries(Object.entries(pages.shots).filter(([key]) => key.startsWith(prefix)));
    return Object.keys(shots).length ? [`### ${title}`, "", measuresTable(Object.entries(shots), url), "", screenSection({ shots }, url), ""] : [];
  });
  const clicks = Object.entries(pages.flows).map(([id, f]) => `${id} ${f.clicks ?? "-"}`);
  if (clicks.length) out.push("### Page flows", `Clicks: ${clicks.join(", ")}`, "", flowSection({ flows: pages.flows }, url), "");
  const js = Object.entries(pages.firstLoadJs).map(([route, size]) => `${route} ${size ? `${size.kb} / ${size.gzipKb}` : "n/a"}`);
  const axe = pages.axe;
  out.unshift(`### Projects, Team and Reports`, "", `axe rules (critical / serious / moderate / minor): ${axe.rules.critical} / ${axe.rules.serious} / ${axe.rules.moderate} / ${axe.rules.minor} (${axe.ruleIds.join(", ") || "none"})`, "", `First-load JS, KB raw / gzip: ${js.join(", ")}`, "");
  return out.join("\n");
}

export function renderRun(m: RunMetrics, url: (file: string) => string): string {
  const calendar = m.shots ? renderReport(m as Metrics, url) : `## ux-bench: ${m.label}\n${m.build.stale ? "\n> Warning: the build was older than the sources; these numbers may not describe this commit.\n" : ""}`;
  return m.pages ? `${calendar}\n${pagesReport(m.pages, url)}` : calendar;
}
