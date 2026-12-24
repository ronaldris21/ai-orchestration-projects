import { describe, expect, it } from "vitest";
import { blockFidelity, cls, median, newDependencies, parseBenchArgs, rawUrl, renderReport, tallyAxe, unionArea, type Metrics } from "./ux-bench";
import { dataShare, judgeCoverage } from "./ux-bench-pages";

describe("parseBenchArgs", () => {
  it("writes to docs/ux-bench/<label> unless --out says otherwise", () => {
    expect(parseBenchArgs(["--label", "v0-baseline"])).toEqual({ label: "v0-baseline", out: "docs/ux-bench/v0-baseline", reportOnly: false });
    expect(parseBenchArgs(["--out", "tmp/x", "--report-only"])).toEqual({ label: "local", out: "tmp/x", reportOnly: true });
  });

  it("refuses an unknown flag, a missing value and a label that is not a plain name", () => {
    expect(() => parseBenchArgs(["--lable", "x"])).toThrow("unknown argument");
    expect(() => parseBenchArgs(["--label"])).toThrow("needs a value");
    expect(() => parseBenchArgs(["--label", "../x"])).toThrow("label");
  });
});

describe("pages coverage", () => {
  const item = { label: "Website redesign", found: true, cut: false, covered: false, shortened: false, blocked: [] as string[] };

  it("fails when nothing is expected and when nothing is found", () => {
    expect(judgeCoverage([]).ok).toBe(false);
    expect(judgeCoverage([{ ...item, found: false }])).toMatchObject({ ok: false, expected: 1, found: 0, problems: ["Website redesign: not found"] });
  });

  it("counts readable and clickable apart, and a shortened name as readable", () => {
    expect(judgeCoverage([item, { ...item, shortened: true }])).toMatchObject({ ok: true, readable: 2, clickable: 2, shortened: 1, problems: [] });
    expect(judgeCoverage([item, { ...item, cut: true }, { ...item, blocked: ["Edit"] }])).toMatchObject({ ok: false, found: 3, readable: 2, clickable: 2 });
  });

  it("measures the data's share of the first screen, clipped to it", () => {
    expect(dataShare([{ x: 0, y: 50, width: 100, height: 500 }], { width: 100, height: 100 })).toBe(50);
  });
});

describe("parseBenchArgs --only", () => {
  it("takes calendar or pages and nothing else", () => {
    expect(parseBenchArgs(["--only", "pages"]).only).toBe("pages");
    expect(parseBenchArgs([]).only).toBeUndefined();
    expect(() => parseBenchArgs(["--only", "team"])).toThrow("calendar or pages");
  });
});

describe("measurements", () => {
  it("takes the middle of the sorted samples", () => {
    expect(median([30, 10, 20])).toBe(20);
    expect(median([4, 1, 3, 2])).toBe(2.5);
  });

  it("counts the worst session window of layout shifts and leaves out shifts right after input", () => {
    const shift = (startTime: number, value: number, hadRecentInput = false) => ({ startTime, value, hadRecentInput });
    expect(cls([])).toBe(0);
    expect(cls([shift(0, 0.1), shift(500, 0.1), shift(3000, 0.15), shift(3100, 0.5, true)])).toBeCloseTo(0.2);
  });

  it("measures the union of boxes, clipped to the viewport, counting an overlap once", () => {
    const viewport = { width: 100, height: 100 };
    expect(unionArea([{ x: 0, y: 0, width: 60, height: 10 }, { x: 40, y: 0, width: 60, height: 10 }], viewport)).toBe(1000);
    expect(unionArea([{ x: 50, y: 50, width: 500, height: 500 }], viewport)).toBe(2500);
    expect(unionArea([], viewport)).toBe(0);
  });

  it("tallies axe results: each rule once per impact, every node, and the contrast nodes", () => {
    const contrast = { id: "color-contrast", impact: "serious", nodes: 3 };
    const label = { id: "label", impact: "critical", nodes: 1 };
    expect(tallyAxe([[contrast], [contrast, label]])).toEqual({
      rules: { critical: 1, serious: 1, moderate: 0, minor: 0 },
      nodes: { critical: 1, serious: 6, moderate: 0, minor: 0 },
      colorContrastNodes: 6,
      ruleIds: ["color-contrast", "label"],
    });
  });

  it("lists runtime dependencies the base does not have, ignoring devDependencies", () => {
    const base = JSON.stringify({ dependencies: { react: "1" } });
    const head = JSON.stringify({ dependencies: { react: "2", "date-picker": "1" }, devDependencies: { axe: "1" } });
    expect(newDependencies(base, head)).toEqual(["date-picker"]);
  });
});

describe("blockFidelity", () => {
  const entries = [
    { label: "Morning", start: 540, minutes: 90 },
    { label: "Noon", start: 720, minutes: 60 },
    { label: "Late", start: 900, minutes: 240 },
    { label: "Tiny", start: 660, minutes: 10 },
    { label: "Overnight", start: 1380, minutes: 120 },
  ];
  const block = (label: string, top: number, height: number) => ({ label: `${label}, 1:00`, top, height });
  // 2 px a minute, 00:00 at y = -1000.
  const exact = [block("Morning", 80, 180), block("Noon", 440, 120), block("Late", 800, 480), block("Tiny", 320, 24), block("Overnight", 1760, 120), block("Overnight", -1000, 120)];

  it("passes blocks that are proportional to their entry, at any scale, with the minimum height and across midnight", () => {
    expect(blockFidelity(exact, entries, 24)).toEqual({ passing: 6, total: 6, unmatched: 0 });
  });

  it("fails a block more than 2 px off and leaves out one that is no seeded entry", () => {
    const blocks = [exact[0]!, exact[1]!, block("Late", 800, 470), block("Tiny", 326, 24), { label: "+3 more", top: 0, height: 24 }];
    expect(blockFidelity(blocks, entries, 24)).toEqual({ passing: 2, total: 4, unmatched: 1 });
  });

  it("has no answer without two starts to take the scale from", () => {
    expect(blockFidelity([block("Morning", 80, 180)], entries, 24)).toBeNull();
  });
});

describe("report", () => {
  it("pins files to a commit on GitHub, from an https or ssh remote", () => {
    for (const remote of ["https://github.com/o/r.git", "git@github.com:o/r.git"]) {
      expect(rawUrl(remote, "abc", "p/a.png")).toBe("https://github.com/o/r/blob/abc/p/a.png?raw=true");
    }
  });

  const metrics: Metrics = {
    label: "v0",
    capturedAt: "2026-01-01T00:00:00.000Z",
    build: { stale: false },
    axe: tallyAxe([]),
    smallTargets: { desktop: 2, mobile: 3 },
    utilizationPct: { week: 61.2, day: 61.2, toolbarFound: true },
    styles: {},
    cls: { load: 0, f1: null },
    pickerVisibleMs: null,
    f5TabPresses: null,
    blockFidelity: { passing: 9, total: 10, unmatched: 0 },
    spacing4px: { onGrid: 3, total: 4 },
    motionMs: { "150": 12 },
    alignmentShare: "todo",
    clicks: { F1: null, F3: 4 },
    firstLoadJs: { kb: 800, gzipKb: 250 },
    newRuntimeDependencies: [],
    flows: { F1: { title: "Last week", status: "unavailable", reason: "no date field" }, F3: { title: "Views", status: "ok", clicks: 4, video: "flows/F3.mp4", gif: "flows/F3.gif" } },
    shots: { "calendar-week@desktop-light": { status: "ok", file: "screens/a.png" }, "picker-open@desktop-light": { status: "unavailable", reason: "no date field" } },
  };

  it("embeds the images and GIFs, links the mp4s and names what is unavailable", () => {
    const report = renderReport(metrics, (file) => `https://x/${file}`);
    expect(report).toContain('src="https://x/screens/a.png"');
    expect(report).toContain("![F3 Views](https://x/flows/F3.gif)");
    expect(report).toContain("[mp4](https://x/flows/F3.mp4)");
    expect(report).toContain("F1 Last week: unavailable (no date field)");
    expect(report).toContain("picker-open: unavailable (no date field)");
    expect(report).toContain("| Time to open the picker (ms, median of 5) | n/a |");
    expect(report).toContain("| Block fidelity, blocks within 2 px | 9 of 10 (0.9) |");
    expect(report).toContain("| Spacing values on the 4 px grid | 0.75 (3 of 4) |");
    expect(report).toContain("| Motion durations in use (ms x elements) | 150 x 12 |");
    expect(report).toContain("| Alignment share | todo |");
  });
});
