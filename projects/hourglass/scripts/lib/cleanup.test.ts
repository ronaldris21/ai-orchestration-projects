import { type ChildProcess, spawn } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it, onTestFinished } from "vitest";
import { pidAlive } from "./proc";

const FIXTURE = join(import.meta.dirname, "..", "..", "tests", "integration", "fixtures", "group-kill.ts");
/** The pid on the run's `grandchild <pid>` line, however long that takes; rejects once the run can no longer print it. */
const grandchildPid = (run: ChildProcess) =>
  new Promise<number>((resolve, reject) => {
    let out = "";
    run.stdout!.on("data", (c: Buffer) => {
      const pid = /grandchild (\d+)\n/.exec((out += c.toString()))?.[1];
      if (pid) resolve(Number(pid));
    });
    run.once("close", (code) => reject(new Error(`the run ended (${code}) without printing the grandchild's pid`)));
  });

describe("killGroupOnCleanup", () => {
  it("SIGTERM to the run kills the stage's whole process group before the run exits", async () => {
    // node --import tsx, not the tsx CLI: the pid we signal is the run itself.
    const run = spawn(process.execPath, ["--import", "tsx", FIXTURE], { stdio: ["ignore", "pipe", "inherit"] });
    let out = "";
    run.stdout.on("data", (c: Buffer) => (out += c.toString()));
    const exited = new Promise<number | null>((resolve) => run.once("exit", (code) => resolve(code)));
    let grandchild = 0;
    // Not a `finally`: that never runs when the test's own limit ends a wait, and this does.
    onTestFinished(() => {
      run.kill("SIGKILL");
      if (grandchild > 0 && pidAlive(grandchild)) process.kill(grandchild, "SIGKILL");
    });
    grandchild = await grandchildPid(run);
    expect(pidAlive(grandchild)).toBe(true);
    run.kill("SIGTERM");
    expect(await exited).toBe(143);
    expect(pidAlive(grandchild), "the grandchild blocked in spawnSync died with the group").toBe(false);
    expect(out, "cleanups see that the run is shutting down, so a killed run records nothing").toContain("shutting-down:true");
  }, 30_000);
});
