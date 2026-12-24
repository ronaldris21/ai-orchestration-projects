// CLK-109 / AC3: the CD worker's one call into the deploy must reach scripts/pipeline.ts with `--env`, and keep the exit
// code. `pnpm run pipeline` does; the bare `pnpm pipeline` rejects `--env` and turns 75 into 1. Real pnpm, stub task.
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { runPipelineDeploy } from "../../scripts/lib/cd/run";
import { type CleanMainTip, assertCleanMainTip, makeCleanMainTip } from "./support/pipeline-fixture";

const SLOW = 30_000;

describe("runPipelineDeploy against a clean main tip", () => {
  let fx: CleanMainTip;
  beforeAll(async () => {
    fx = await makeCleanMainTip();
  }, SLOW);
  afterAll(() => fx?.cleanup(), SLOW);
  afterEach(() => vi.unstubAllEnvs());

  const run = async (exit: number, env: "testing" | "production" = "testing") => {
    assertCleanMainTip(fx);
    vi.stubEnv("PIPELINE_STUB_MARKER", fx.marker);
    vi.stubEnv("PIPELINE_STUB_EXIT", String(exit));
    vi.stubEnv("pnpm_config_cache_dir", join(fx.dir, "../../../cache"));
    return runPipelineDeploy(env, fx.dir, join(fx.dir, "../../../cd.log"));
  };

  it("ok: the stub ran with `deploy --env testing`", async () => {
    expect((await run(0)).result).toBe("ok");
    expect(fx.markerLines().at(-1)).toBe("deploy --env testing");
  }, SLOW);

  it("ok: production is named in the call", async () => {
    expect((await run(0, "production")).result).toBe("ok");
    expect(fx.markerLines().at(-1)).toBe("deploy --env production");
  }, SLOW);

  it("exit 75 is busy and exit 1 is failed (the code survives)", async () => {
    expect((await run(75)).result).toBe("busy");
    expect((await run(1)).result).toBe("failed");
    expect(fx.markerLines().length).toBe(4);
  }, SLOW);
});
