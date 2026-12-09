import { describe, expect, it } from "vitest";
import { run, waitForChildren } from "./exec";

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

  it("inheritEnv: false gives the child exactly opts.env: an ambient DOCKER_HOST does not reach it", async () => {
    const was = process.env.DOCKER_HOST;
    process.env.DOCKER_HOST = "unix:///leak-canary.sock";
    try {
      const inherited = await run("/usr/bin/env", [], { env: { A: "1" } });
      const replaced = await run("/usr/bin/env", [], { env: { A: "1", GONE: undefined }, inheritEnv: false });
      expect(inherited.out).toContain("DOCKER_HOST=unix:///leak-canary.sock");
      expect(replaced.out.trim().split("\n").sort()).toEqual(["A=1"]);
    } finally {
      if (was === undefined) delete process.env.DOCKER_HOST;
      else process.env.DOCKER_HOST = was;
    }
  });

  it("a signal that fires kills a running child: run rejects with the reason and nothing stays in flight", async () => {
    const ctl = new AbortController();
    const t0 = Date.now();
    const pending = run("sleep", ["30"], { signal: ctl.signal });
    setTimeout(() => ctl.abort(new Error("deploy lock lost")), 100);
    await expect(pending).rejects.toThrow("deploy lock lost");
    await waitForChildren();
    expect(Date.now() - t0).toBeLessThan(2_000);
  });
});
