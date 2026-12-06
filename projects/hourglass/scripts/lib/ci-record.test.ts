import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildRecord, writeRecord } from "./ci-record";

const EXPECTED = ["lint", "test:unit"] as const;
const green = EXPECTED.map((name) => ({ name, ok: true, seconds: 1 }));
const base = {
  sha: "a".repeat(40),
  endSha: "a".repeat(40),
  branch: "t/x",
  cleanAtStart: true,
  cleanAtEnd: true,
  stages: green,
  expectedStages: EXPECTED,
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
    expect(buildRecord({ ...base, stages: [green[0], { name: "test:unit", ok: false, seconds: 1 }] }).ok).toBe(false);
    expect(buildRecord({ ...base, stages: [green[0]] }).ok).toBe(false);
    expect(buildRecord({ ...base, stages: [] }).ok).toBe(false);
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
