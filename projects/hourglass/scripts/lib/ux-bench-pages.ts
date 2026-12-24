// The pure half of the Projects, Team and Reports captures: their shape in metrics.json and their part of report.md.
import { type AxeTally, type Flow, flowSection, type Metrics, renderReport, screenSection, type Shot } from "./ux-bench";

export type PageShot = Shot;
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

function pagesReport(pages: PagesMetrics, url: (file: string) => string): string {
  const out = SECTIONS.flatMap(([title, prefix]) => {
    const shots = Object.fromEntries(Object.entries(pages.shots).filter(([key]) => key.startsWith(prefix)));
    return Object.keys(shots).length ? [`### ${title}`, screenSection({ shots }, url), ""] : [];
  });
  if (Object.keys(pages.flows).length) out.push("### Page flows", flowSection({ flows: pages.flows }, url), "");
  return out.join("\n");
}

export function renderRun(m: RunMetrics, url: (file: string) => string): string {
  const calendar = m.shots ? renderReport(m as Metrics, url) : `## ux-bench: ${m.label}\n${m.build.stale ? "\n> Warning: the build was older than the sources; these numbers may not describe this commit.\n" : ""}`;
  return m.pages ? `${calendar}\n${pagesReport(m.pages, url)}` : calendar;
}
