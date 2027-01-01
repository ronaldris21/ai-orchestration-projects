// The product's commands reach `pnpm pipeline` whole: the usage line names each one, and a word it doesn't know runs
// nothing. Only an unknown command and no command are started here, never a real one.
import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { COMMANDS } from "./command-args";
import { PROJECT_ROOT } from "./env";
import { DEPLOY } from "./pipeline-commands";

const USAGE =
  "usage: pnpm pipeline <ci | preview | status | preflight | deploy | rollback | cd | cd-once | cd:install | cd:uninstall | deploy-dev | nightly | nightly:install | nightly:uninstall>\n";

describe("pnpm pipeline", () => {
  it.each([["no command", []], ["an unknown command", ["no-such-command"]]])("%s prints the usage line and exits 2", (_label, args) => {
    const r = spawnSync("pnpm", ["exec", "tsx", "scripts/pipeline.ts", ...args], { cwd: PROJECT_ROOT, encoding: "utf8" });
    expect(r).toMatchObject({ status: 2, stdout: "", stderr: USAGE });
  });

  it("the usage line names every command there is", () => {
    const named = /<(.*)>/.exec(USAGE)?.[1]?.split(" | ") ?? [];
    expect(Object.keys(DEPLOY.guarded).sort()).toEqual(Object.keys(COMMANDS).sort());
    expect([...named].sort()).toEqual(["ci", "preview", "status", ...Object.keys(DEPLOY.guarded), ...Object.keys(DEPLOY.plain)].sort());
  });

  it("only production has a second address in `status`", async () => {
    expect(await DEPLOY.status.besideApp("development", 1, "x")).toEqual([]);
    expect(await DEPLOY.status.besideApp("testing", 1, "x")).toEqual([]);
  });
});
