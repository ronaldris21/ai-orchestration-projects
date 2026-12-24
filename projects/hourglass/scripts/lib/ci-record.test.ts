import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildRecord, writeRecord } from "./ci-record";
import { stagesFor } from "./ci-stages";
import { DEPLOY_STAGE } from "./deploy-test-paths";

const green = stagesFor("ran").map((name) => ({ name, ok: true, seconds: 1 }));
const base = {
  sha: "a".repeat(40),
  endSha: "a".repeat(40),
  branch: "t/x",
  cleanAtStart: true,
  cleanAtEnd: true,
  stages: green,
  tree: "c".repeat(40),
  deployTests: "ran" as const,
  deployTestsReason: "forced (--deploy-tests always)",
  deployTestsBase: null,
  startedAt: new Date(0),
  finishedAt: new Date(1000),
};

describe("buildRecord", () => {
  it("is ok for a clean tree, a stable HEAD and every stage green", () => {
    expect(buildRecord(base).ok).toBe(true);
  });
  it("is not ok when the tree was dirty at the start or the end", () => {
    expect(buildRecord({ ...base, cleanAtStart: false }).ok).toBe(false);
    const r = buildRecord({ ...base, cleanAtEnd: false });
    expect(r.ok).toBe(false);
    expect(r.clean).toBe(false);
  });
  it("is not ok when HEAD moved during the run, or the SHA is unknown", () => {
    expect(buildRecord({ ...base, endSha: "b".repeat(40) }).ok).toBe(false);
    expect(buildRecord({ ...base, sha: "unknown", endSha: "unknown" }).ok).toBe(false);
  });
  it("is not ok when a stage failed, was skipped or is missing", () => {
    expect(buildRecord({ ...base, stages: green.map((s) => (s.name === "test:unit" ? { ...s, ok: false } : s)) }).ok).toBe(false);
    expect(buildRecord({ ...base, stages: green.filter((s) => s.name !== "test:unit") }).ok).toBe(false);
    expect(buildRecord({ ...base, stages: [] }).ok).toBe(false);
  });
});

describe("buildRecord and the deploy tests (CLK-246)", () => {
  const without = green.filter((s) => s.name !== DEPLOY_STAGE);

  it("is not ok when the run said `ran` and the deploy stage is missing", () => {
    expect(buildRecord({ ...base, stages: without }).ok).toBe(false);
  });

  it("is ok without the deploy stage when the run said `skipped`, and every other stage still counts", () => {
    expect(buildRecord({ ...base, deployTests: "skipped", stages: without }).ok).toBe(true);
    expect(buildRecord({ ...base, deployTests: "skipped", stages: without.slice(1) }).ok).toBe(false);
  });

  it("records the tree and the decision", () => {
    expect(buildRecord({ ...base, deployTests: "skipped", deployTestsReason: "no deploy paths changed", deployTestsBase: "d".repeat(40), stages: without })).toMatchObject({
      tree: base.tree,
      deployTests: "skipped",
      deployTestsReason: "no deploy paths changed",
      deployTestsBase: "d".repeat(40),
    });
  });
});

describe("writeRecord", () => {
  it("writes <sha>.json into the given dir and overwrites on a re-run", () => {
    const dir = mkdtempSync(join(tmpdir(), "ci-record-"));
    const file = writeRecord(dir, buildRecord(base));
    expect(file).toBe(join(dir, `${base.sha}.json`));
    expect(JSON.parse(readFileSync(file, "utf8")).ok).toBe(true);
    writeRecord(dir, buildRecord({ ...base, cleanAtEnd: false }));
    expect(JSON.parse(readFileSync(file, "utf8")).ok).toBe(false);
  });
});
