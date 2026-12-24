// CLK-109 / AC4: the docs say what `pnpm pipeline <name>` really does, and never promise an exit code it does not give.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "../..");
const read = (rel: string) => readFileSync(join(root, rel), "utf8");
const claude = read("CLAUDE.md");
const operations = read("docs/operations.md");
const scriptsRule = read("../../.claude/rules/hourglass-scripts.md");
const classes = read(".ai-setup/classes.tsv");

describe("pipeline docs", () => {
  it("CLAUDE.md explains pipelineBase and the exit-code mapping on the `pnpm pipeline <name>` line", () => {
    const line = claude.split("\n").find((l) => l.startsWith("- `pnpm pipeline <name>` is pnpm 12's built-in"));
    expect(line).toBeDefined();
    expect(line).toContain("pipelineBase");
    expect(line).toContain("tests/unit/pipeline-entry.test.ts");
    expect(line).toContain("Cannot resolve the merge base");
    expect(line).toContain("exits 1 for any failing task");
    expect(line).not.toMatch(/silently/i);
  });

  it("no doc or rule says the bare `pnpm pipeline` can silently do nothing", () => {
    for (const text of [claude, operations, scriptsRule]) expect(text).not.toMatch(/silently do nothing/i);
  });

  it("exit 75 is attributed to `pnpm run pipeline deploy`, never to a named `pnpm pipeline` command", () => {
    expect(operations).not.toMatch(/\(exit 75\)/);
    expect(operations).toMatch(/exit 75 from `pnpm run pipeline deploy --env production`/);
    expect(operations).toMatch(/`pnpm pipeline deploy-testing` reports it as exit 1/);
  });

  // CLK-320: a command without --env is refused, so no live doc may show one. Roadmap and audits are history.
  it("every `pipeline deploy` and `pipeline rollback` in a live doc names its environment", () => {
    const docs = (readdirSync(join(root, "docs"), { recursive: true }) as string[])
      .filter((f) => f.endsWith(".md") && f !== "roadmap.md" && !f.startsWith("audits/"))
      .map((f) => `docs/${f}`);
    const live = ["CLAUDE.md", ".claude/skills/verify-hourglass/SKILL.md", "infra/docker-compose.yml", "playwright.smoke.config.ts", ...docs];
    const unnamed = live.flatMap((file) => {
      const text = read(file).replace(/\s*\n\s*(?:#|\/\/)?\s*/g, " ");
      const hits = text.matchAll(/pipeline (?:run )?(?:deploy|rollback)(?![-\w])(?! --env (?:production|testing|<env>)).{0,30}/g);
      return [...hits].map((m) => `${file}: ${m[0]}`);
    });
    expect(unnamed).toEqual([]);
  });

  it("the Rules table row and the class registry name the enforcer", () => {
    expect(claude).toMatch(/A named pipeline never exits 0 without running its script/);
    expect(classes).toMatch(/^pipeline-silent-noop\tpnpm-pipeline-nothing-to-run\tprojects\/hourglass\/tests\/unit\/pipeline-entry\.test\.ts$/m);
  });
});
