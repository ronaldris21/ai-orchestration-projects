import { describe, expect, it } from "vitest";
import { baselineRises, compare, improvements, lowered, pageRedirectProblems, type Baseline, type Current, type Finding } from "./quality";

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

describe("page-level redirect() under loading.tsx", () => {
  const loading = { path: "src/app/(app)/loading.tsx", text: "export default function Loading() { return null; }" };
  const page = (text: string, path = "src/app/(app)/page.tsx") => ({ path, text });
  const run = (...files: { path: string; text: string }[]) => pageRedirectProblems(files);

  it("fails a page that calls redirect() in the segment that has a loading.tsx, naming file, line and the fix", () => {
    const problems = run(loading, page('import { redirect } from "next/navigation";\n\nexport default function Home() {\n  redirect("/tracker");\n}\n'));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("src/app/(app)/page.tsx:4");
    expect(problems[0]).toContain("next.config.ts");
  });

  it("fails a multi-line redirect( call", () => {
    const text = 'export default function Home() {\n  redirect(\n    "/tracker",\n    RedirectType.replace,\n  );\n}\n';
    expect(run(loading, page(text))[0]).toContain("src/app/(app)/page.tsx:2");
    expect(run(loading, page("redirect\n  (\n'/x')"))).toHaveLength(1);
  });

  it("fails permanentRedirect( and a loading.tsx in an ancestor segment", () => {
    const ancestor = { path: "src/app/loading.tsx", text: "" };
    expect(run(ancestor, page('permanentRedirect("/x")', "src/app/(app)/reports/page.tsx"))).toHaveLength(1);
  });

  it("passes redirect() in a server action, a route handler or a layout", () => {
    expect(run(loading, { path: "src/app/(app)/actions.ts", text: 'redirect("/x")' })).toEqual([]);
    expect(run(loading, { path: "src/app/(app)/api/route.ts", text: 'redirect("/x")' })).toEqual([]);
    expect(run(loading, { path: "src/app/(app)/layout.tsx", text: 'redirect("/x")' })).toEqual([]);
  });

  it("passes when no loading.tsx covers the page, including one in a sibling segment", () => {
    expect(run(page('redirect("/x")'))).toEqual([]);
    expect(run({ path: "src/app/(app)/tags/loading.tsx", text: "" }, page('redirect("/x")'))).toEqual([]);
  });

  it("passes a page that only mentions redirect( in a comment", () => {
    expect(run(loading, page('// redirect("/x") moved to next.config.ts\n/* redirect(\n"/y") */\nexport default () => null;'))).toEqual([]);
  });

  it("still sees a redirect( that follows a URL on the same line", () => {
    expect(run(loading, page('const u = "https://x.example/a"; redirect(u);'))).toHaveLength(1);
  });

  it("passes a page with an opt-out that gives a reason, and fails one without a reason", () => {
    expect(run(loading, page('// allow-page-redirect: per-user landing page\nredirect(dest)'))).toEqual([]);
    expect(run(loading, page('// allow-page-redirect:\nredirect(dest)'))).toHaveLength(1);
  });
});
