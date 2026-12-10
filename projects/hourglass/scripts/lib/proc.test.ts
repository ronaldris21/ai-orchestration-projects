import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";
import { type Ident, classify, liveness, readIdent } from "./proc";

const rec: Ident = { pid: 4242, start: "Thu Dec 10 00:33:38 2026", command: "node server.js" };

describe("classify", () => {
  it("a missing process is gone", () => {
    expect(classify(rec, null)).toBe("gone");
  });
  it("the same start time and command is ours", () => {
    expect(classify(rec, { ...rec })).toBe("ours");
  });
  it("another start time is a reused pid", () => {
    expect(classify(rec, { ...rec, start: "Thu Dec 10 00:33:39 2026" })).toBe("reused");
  });
  it("another command line is a reused pid", () => {
    expect(classify(rec, { ...rec, command: "node other.js" })).toBe("reused");
  });
  it("a ps failure is unknown, never ours", () => {
    expect(classify(rec, "unknown")).toBe("unknown");
  });
});

describe("readIdent", () => {
  it("reads this process: a 24-character start time and its command line", () => {
    const me = readIdent(process.pid);
    expect(me).not.toBeNull();
    expect(me).not.toBe("unknown");
    if (typeof me !== "object" || me === null) return;
    expect(me.pid).toBe(process.pid);
    expect(me.start).toHaveLength(24);
    expect(me.command).toContain("node");
    expect(liveness(me)).toBe("ours");
  });
  it("a pid that does not exist is null", () => {
    const child = spawn(process.execPath, ["-e", ""]);
    return new Promise<void>((resolve) =>
      child.once("exit", () => {
        expect(readIdent(child.pid ?? 0)).toBeNull();
        resolve();
      }),
    );
  });
  it("is null for a pid that is not a positive integer", () => {
    expect(readIdent(0)).toBeNull();
    expect(readIdent(-5)).toBeNull();
    expect(readIdent(1.5)).toBeNull();
  });
  it("a ps that fails reads as unknown, and unknown is never ours", () => {
    const saved = process.env.PATH;
    process.env.PATH = "/nonexistent";
    try {
      expect(readIdent(process.pid)).toBe("unknown");
      expect(liveness({ pid: process.pid, start: "x".repeat(24), command: "c" })).toBe("unknown");
    } finally {
      process.env.PATH = saved;
    }
  });
});
