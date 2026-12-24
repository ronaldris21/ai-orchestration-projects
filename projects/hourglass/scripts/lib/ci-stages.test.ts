import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PROJECT_ROOT } from "./env";
import { CI_STAGES, stagesFor } from "./ci-stages";
import { DEPLOY_STAGE } from "./deploy-test-paths";
import { BASELINE_PLATFORM, visualPlatformProblem } from "./visual";

const pkg = JSON.parse(readFileSync(join(PROJECT_ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> };

describe("CI_STAGES", () => {
  it("runs the visual suite after the build and the e2e suite", () => {
    const at = (name: (typeof CI_STAGES)[number]) => CI_STAGES.indexOf(name);
    expect(at("test:visual")).toBeGreaterThan(at("build"));
    expect(at("test:visual")).toBeGreaterThan(at("test:e2e"));
  });

  it("runs the dependency audit right after the migration check", () => {
    expect(CI_STAGES.slice(0, 2)).toEqual(["migrations", "audit"]);
    expect(pkg.scripts.audit).toBe("tsx scripts/check-audit.ts");
  });

  it("names only package.json scripts and lists none twice", () => {
    for (const stage of CI_STAGES) expect(pkg.scripts, stage).toHaveProperty(stage);
    expect(new Set(CI_STAGES).size).toBe(CI_STAGES.length);
  });

  it("runs the visual suite through the platform check", () => {
    expect(pkg.scripts["test:visual"]).toContain("scripts/visual.ts");
    expect(pkg.scripts["test:visual:update"]).toContain("scripts/visual.ts");
  });
});

describe("stagesFor (CLK-246)", () => {
  it("runs the deploy stage directly after test:integration", () => {
    expect(stagesFor("ran")).toEqual(CI_STAGES);
    expect(CI_STAGES.indexOf(DEPLOY_STAGE)).toBe(CI_STAGES.indexOf("test:integration") + 1);
  });

  it("drops only the deploy stage on a skip", () => {
    expect(stagesFor("skipped")).toEqual(CI_STAGES.filter((s) => s !== DEPLOY_STAGE));
    expect(stagesFor("skipped")).toHaveLength(CI_STAGES.length - 1);
  });
});

describe("visualPlatformProblem", () => {
  it("allows the platform the baseline was rendered on", () => {
    expect(visualPlatformProblem(BASELINE_PLATFORM)).toBeNull();
  });

  it("names the baseline platform and this one on any other", () => {
    const message = visualPlatformProblem("linux");
    expect(message).toContain(BASELINE_PLATFORM);
    expect(message).toContain("linux");
  });
});
