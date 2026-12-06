import { describe, expect, it } from "vitest";
import { baselineRises, compare, improvements, lowered, type Baseline, type Current, type Finding } from "./quality";

const f = (file: string, line: number, rule: Finding["rule"] = "complexity"): Finding => ({ file, line, rule, message: "too complex" });
const baseline: Baseline = { eslint: { "src/a.ts": { complexity: 1 } }, duplication: { clones: 2 } };
const same: Current = { findings: [f("src/a.ts", 10)], clones: [{ a: "x:1", b: "y:1", lines: 9 }, { a: "x:5", b: "y:5", lines: 9 }] };

describe("quality ratchet", () => {
  it("passes at the baseline", () => expect(compare(baseline, same)).toEqual([]));

  it("fails on a new finding in a new file, naming file:line", () => {
    const problems = compare(baseline, { ...same, findings: [...same.findings, f("src/b.ts", 42)] });
    expect(problems.join("\n")).toContain("src/b.ts:42");
  });

  it("fails when a file's count rises", () => {
    expect(compare(baseline, { ...same, findings: [f("src/a.ts", 10), f("src/a.ts", 30)] })).not.toEqual([]);
  });

  it("fails on a new clone", () => {
    const clones = [...same.clones, { a: "z:1", b: "w:1", lines: 12 }];
    expect(compare(baseline, { ...same, clones }).join("\n")).toContain("z:1 <-> w:1");
  });

  it("passes and reports an improvement when counts drop", () => {
    const better: Current = { findings: [], clones: [] };
    expect(compare(baseline, better)).toEqual([]);
    expect(improvements(baseline, better)).toHaveLength(2);
  });

  it("lowered() writes a lower baseline and refuses a higher one", () => {
    expect(lowered(baseline, { findings: [], clones: same.clones })).toEqual({
      next: { eslint: {}, duplication: { clones: 2 } },
    });
    expect("problems" in lowered(baseline, { ...same, findings: [f("src/b.ts", 1)] })).toBe(true);
  });

  it("fails when the branch's baseline is higher than the base's", () => {
    expect(baselineRises(baseline, baseline)).toEqual([]);
    expect(baselineRises(baseline, { ...baseline, duplication: { clones: 3 } })).toHaveLength(1);
    expect(baselineRises(baseline, { ...baseline, eslint: { "src/a.ts": { complexity: 2 } } })).toHaveLength(1);
    expect(baselineRises(baseline, { ...baseline, eslint: { ...baseline.eslint, "src/new.ts": { "max-params": 1 } } })).toHaveLength(1);
    expect(baselineRises(baseline, { eslint: {}, duplication: { clones: 0 } })).toEqual([]);
  });
});
