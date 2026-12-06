import { describe, expect, it } from "vitest";
import { run } from "./exec";

describe("run", () => {
  it("settles once the child exits, even if a grandchild keeps its stdout open", async () => {
    // The shell exits at once; the background sleep inherits stdout and would hold it open for 30 s.
    const t0 = Date.now();
    const r = await run("sh", ["-c", "sleep 30 & echo $!"]);
    const grandchild = Number(r.out.trim());
    try {
      expect(r.code).toBe(0);
      expect(grandchild).toBeGreaterThan(0);
      expect(Date.now() - t0).toBeLessThan(10_000);
    } finally {
      if (grandchild > 0) process.kill(grandchild, "SIGKILL");
    }
  });

  it("still returns everything a normal child prints", async () => {
    const r = await run("sh", ["-c", "echo out; echo err >&2; exit 3"]);
    expect(r).toEqual({ code: 3, out: "out\n", err: "err\n" });
  });
});
