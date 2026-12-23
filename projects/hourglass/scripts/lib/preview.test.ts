import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { HOST, type Liveness } from "./proc";
import { type Caller, PreviewRecord, decideStop, parsePreviewArgs, previewStatePath, sweepLockFromEnv, validBranchName } from "./preview";

const ident = (pid: number) => ({ pid, start: "Thu Dec 10 00:33:38 2026", command: "node server.js" });
const rec = (over: Partial<PreviewRecord> = {}): PreviewRecord => ({
  v: 1, branch: "b", worktree: "/w", host: HOST, startedBy: "agent", phase: "ready",
  supervisor: ident(100), server: ident(101), port: 3333, url: "http://127.0.0.1:3333", db: "preview_1700000000000_abc123",
  createdAt: "2026-12-10T00:00:00Z", ...over,
});
const caller = (over: Partial<Caller> = {}): Caller => ({ worktree: "/w", host: HOST, isAgent: true, ...over });
const live = (supervisor: Liveness, server: Liveness | null = supervisor) => ({ supervisor, server });

describe("decideStop", () => {
  it("no record: none", () => {
    expect(decideStop(null, caller(), live("gone"))).toEqual({ kind: "none" });
  });
  it("a record for another worktree or host is refused", () => {
    expect(decideStop(rec({ worktree: "/other" }), caller(), live("ours")).kind).toBe("refuse");
    expect(decideStop(rec({ host: "elsewhere" }), caller(), live("ours")).kind).toBe("refuse");
  });
  it("a preview the owner started is refused for an agent and allowed for a human", () => {
    const human = rec({ startedBy: "human" });
    expect(decideStop(human, caller({ isAgent: true }), live("ours")).kind).toBe("refuse");
    expect(decideStop(human, caller({ isAgent: false }), live("ours")).kind).toBe("signal-supervisor");
  });
  it("an agent may clean up a human-started record whose processes are gone", () => {
    expect(decideStop(rec({ startedBy: "human" }), caller({ isAgent: true }), live("gone")).kind).toBe("stale");
  });
  it("our supervisor is signalled", () => {
    expect(decideStop(rec(), caller(), live("ours")).kind).toBe("signal-supervisor");
  });
  it("a dead supervisor with our server left over stops the server", () => {
    expect(decideStop(rec(), caller(), live("gone", "ours")).kind).toBe("stop-server");
    expect(decideStop(rec(), caller(), live("reused", "ours")).kind).toBe("stop-server");
  });
  it("both gone: stale", () => {
    expect(decideStop(rec(), caller(), live("gone")).kind).toBe("stale");
  });
  it("both reused: stale, never a signal", () => {
    expect(decideStop(rec(), caller(), live("reused")).kind).toBe("stale");
    expect(decideStop(rec(), caller(), live("reused", "gone")).kind).toBe("stale");
  });
  it("anything unknown is refused", () => {
    expect(decideStop(rec(), caller(), live("unknown", "ours")).kind).toBe("refuse");
    expect(decideStop(rec(), caller(), live("ours", "unknown")).kind).toBe("refuse");
    expect(decideStop(rec(), caller(), live("gone", "unknown")).kind).toBe("refuse");
  });
  it("no signal kind ever comes out for a process that is not ours", () => {
    const states: Liveness[] = ["gone", "reused", "unknown"];
    for (const supervisor of states) {
      for (const server of [...states, null]) {
        const kind = decideStop(rec(), caller(), { supervisor, server }).kind;
        expect(["signal-supervisor", "stop-server"]).not.toContain(kind);
      }
    }
  });
});

describe("PreviewRecord", () => {
  it("accepts a good record and rejects forged ones", () => {
    expect(PreviewRecord.safeParse(rec()).success).toBe(true);
    expect(PreviewRecord.safeParse({ ...rec(), v: 2 }).success).toBe(false);
    expect(PreviewRecord.safeParse(rec({ supervisor: ident(1) })).success).toBe(false);
    expect(PreviewRecord.safeParse(rec({ db: "hourglass_test" })).success).toBe(false);
    expect(PreviewRecord.safeParse(rec({ port: 3000 })).success).toBe(false);
    expect(PreviewRecord.safeParse({ ...rec(), supervisor: undefined }).success).toBe(false);
  });
});

describe("previewStatePath", () => {
  it("keeps branches that differ only in a slash apart and never puts a slash in the file name", () => {
    const a = previewStatePath("/w", "t/CLK-1-x");
    const b = previewStatePath("/w", "t_CLK-1-x");
    expect(a).not.toBe(b);
    expect(a.slice("/w/.ai-setup/.state/preview/".length)).not.toContain("/");
  });
});

describe("preview arguments", () => {
  it("--stop takes at most one branch, and a branch needs --stop", () => {
    expect(parsePreviewArgs([])).toEqual({ stop: false, branch: undefined });
    expect(parsePreviewArgs(["--stop"])).toEqual({ stop: true, branch: undefined });
    expect(parsePreviewArgs(["--stop", "t/x"])).toEqual({ stop: true, branch: "t/x" });
    expect(parsePreviewArgs(["t/x"])).toBeNull();
    expect(parsePreviewArgs(["--stop", "a", "b"])).toBeNull();
    expect(parsePreviewArgs(["--nope"])).toBeNull();
  });
  it("rejects names that are not branch names", () => {
    expect(validBranchName("t/CLK-173-pipeline-preview-stop")).toBe(true);
    for (const bad of ["", "-x", "a b", "../etc", "a..b", "@{-1}", "x".repeat(251), "a;rm -rf"]) {
      expect(validBranchName(bad), bad).toBe(false);
    }
  });
});

describe("sweepLockFromEnv", () => {
  it("honours HOURGLASS_SWEEP_LOCK only under the test runner", () => {
    expect(sweepLockFromEnv({ VITEST: "true", HOURGLASS_SWEEP_LOCK: "preview-stop-test-1" })).toBe("preview-stop-test-1");
    expect(sweepLockFromEnv({ HOURGLASS_SWEEP_LOCK: "preview-stop-test-1" })).toBeUndefined();
    expect(sweepLockFromEnv({ VITEST: "true" })).toBeUndefined();
    expect(sweepLockFromEnv({ VITEST: "true", HOURGLASS_SWEEP_LOCK: "" })).toBeUndefined();
  });
});

describe("the preview skill", () => {
  const skill = readFileSync(join(import.meta.dirname, "..", "..", ".claude", "skills", "verify-hourglass", "SKILL.md"), "utf8");
  it("tells agents to stop a preview with --stop before they finish", () => {
    expect(skill).toContain("pnpm run pipeline preview --stop");
  });
  it("never has an agent kill a preview in a command block", () => {
    const blocks = [...skill.matchAll(/```bash\n([\s\S]*?)```/g)].map((m) => m[1] ?? "");
    for (const block of blocks) expect(block).not.toMatch(/\b(kill|pkill)\b/);
  });
});
