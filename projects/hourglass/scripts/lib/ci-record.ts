// The independent per-SHA record of a `pnpm pipeline ci` run: the orchestrator merges on this file, not on pasted output.
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stagesFor } from "./ci-stages";

export type StageResult = { name: string; ok: boolean; seconds: number };

export type CiRecord = {
  sha: string;
  endSha: string;
  branch: string;
  clean: boolean;
  ok: boolean;
  /** HEAD's tree at the start ("unknown" if unreadable): a deploy of another commit with this tree reuses the run. */
  tree: string;
  deployTests: "ran" | "skipped";
  deployTestsReason: string;
  deployTestsBase: string | null;
  startedAt: string;
  finishedAt: string;
  stages: StageResult[];
};

type Input = {
  sha: string;
  endSha: string;
  branch: string;
  cleanAtStart: boolean;
  cleanAtEnd: boolean;
  stages: StageResult[];
  tree: string;
  deployTests: CiRecord["deployTests"];
  deployTestsReason: string;
  deployTestsBase: string | null;
  startedAt: Date;
  finishedAt: Date;
};

/** `ok` needs a clean tree and the same HEAD at start and end, and every stage of `stagesFor(deployTests)` passing. */
export function buildRecord(i: Input): CiRecord {
  const clean = i.cleanAtStart && i.cleanAtEnd;
  const allPass = stagesFor(i.deployTests).every((name) => i.stages.some((s) => s.name === name && s.ok));
  return {
    sha: i.sha,
    endSha: i.endSha,
    branch: i.branch,
    clean,
    ok: clean && i.sha === i.endSha && i.sha !== "unknown" && allPass,
    tree: i.tree,
    deployTests: i.deployTests,
    deployTestsReason: i.deployTestsReason,
    deployTestsBase: i.deployTestsBase,
    startedAt: i.startedAt.toISOString(),
    finishedAt: i.finishedAt.toISOString(),
    stages: i.stages,
  };
}

/** Where records live, under the main checkout's project folder, so every worktree and deploy reads the same ones. */
export const ciRecordDir = (sharedProject: string): string => join(sharedProject, ".ai-setup", "runs", "ci-sha");

/** Writes `<dir>/<sha>.json` atomically (tmp file + rename); the last run of a SHA wins. Returns the path. */
export function writeRecord(dir: string, record: CiRecord): string {
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${record.sha}.json`);
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(record, null, 2)}\n`);
  renameSync(tmp, file);
  return file;
}
