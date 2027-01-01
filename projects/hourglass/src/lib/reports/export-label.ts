export type ExportedReport = "summary" | "detailed" | "weekly";

// What one of each file's rows is: the detailed file lists entries, the other two list the report's groups.
const NOUNS: Record<ExportedReport, [one: string, many: string]> = {
  detailed: ["entry", "entries"],
  summary: ["group", "groups"],
  weekly: ["group", "groups"],
};

/** What the export button says. `count` covers the whole filtered report, not only what is on screen. */
export function exportLabel(report: ExportedReport, count: number): string {
  const [one, many] = NOUNS[report];
  return count === 1 ? `Export 1 ${one}` : `Export all ${count.toLocaleString("en-US")} ${many}`;
}
