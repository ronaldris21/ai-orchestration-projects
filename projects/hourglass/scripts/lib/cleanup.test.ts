import { spawn } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { pidAlive } from "./proc";

const FIXTURE = join(import.meta.dirname, "..", "..", "tests", "integration", "fixtures", "group-kill.ts");
const waitFor = async (what: string, ok: () => boolean, ms = 10_000) => {
  const until = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 50));
  }
};

describe("killGroupOnCleanup", () => {
  it("SIGTERM to the run kills the stage's whole process group before the run exits", async () => {
    // node --import tsx, not the tsx CLI: the pid we signal is the run itself.
    const run = spawn(process.execPath, ["--import", "tsx", FIXTURE], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    run.stdout.on("data", (c: Buffer) => (out += c.toString()));
    const exited = new Promise<number | null>((resolve) => run.once("exit", (code) => resolve(code)));
    let grandchild = 0;
    try {
      await waitFor("the grandchild's pid", () => /grandchild \d+/.test(out));
      grandchild = Number(/grandchild (\d+)/.exec(out)?.[1]);
      expect(pidAlive(grandchild)).toBe(true);
      run.kill("SIGTERM");
      expect(await exited).toBe(143);
      expect(pidAlive(grandchild), "the grandchild blocked in spawnSync died with the group").toBe(false);
      expect(out, "cleanups see that the run is shutting down, so a killed run records nothing").toContain("shutting-down:true");
    } finally {
      run.kill("SIGKILL");
      if (grandchild > 0 && pidAlive(grandchild)) process.kill(grandchild, "SIGKILL");
    }
  }, 30_000);
});
